import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import mail from '@adonisjs/mail/services/main'
import { MailResponse } from '@adonisjs/mail'
import { errors } from '@vinejs/vine'
import User from '#models/user'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import MailSettingsService from '#services/settings/mail_settings_service'
import MailService from '#services/mail/mail_service'
import UserRecipientService from '#services/account/user_recipient_service'

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  throw new Error('Timed out waiting for async condition')
}

test.group('System email (K011)', (group) => {
  group.tap((t) => t.timeout(15_000))

  group.each.teardown(async () => {
    mail.restore()
    const settings = await app.container.make(MailSettingsService)
    settings.clearCache()
    await InstanceSetting.query().delete()
    await db.from('outbox').delete()
    await ActivityLog.query().delete()
    await User.query().where('email', 'like', '%@k011-test.local').delete()
  })

  test('AC1: instance_settings exists with expected columns and types', async ({ assert }) => {
    const columns = await db
      .from('information_schema.columns')
      .select('column_name', 'data_type', 'is_nullable')
      .where({ table_schema: 'public', table_name: 'instance_settings' })
      .orderBy('column_name')

    assert.deepEqual(columns, [
      { column_name: 'key', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'secret_value_encrypted', data_type: 'bytea', is_nullable: 'YES' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
      { column_name: 'value', data_type: 'jsonb', is_nullable: 'NO' },
    ])

    const pk = await db.rawQuery(`
      SELECT a.attname AS column_name
      FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = 'public.instance_settings'::regclass AND i.indisprimary
    `)
    assert.deepEqual(pk.rows, [{ column_name: 'key' }])
  })

  test('AC2 & AC10: saving mail settings encrypts the secret, never exposes or logs it, and writes an activity log entry', async ({
    assert,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Mail Admin',
      email: 'admin-ac2@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)

    const rawSecret = 'super-secret-smtp-pass-98765'
    const logChunkMessages: string[] = []
    const appLogger = logger.use('app') as unknown as {
      info: (...args: unknown[]) => void
      warn: (...args: unknown[]) => void
      error: (...args: unknown[]) => void
    }
    const origInfo = appLogger.info.bind(appLogger)
    const origWarn = appLogger.warn.bind(appLogger)
    const origError = appLogger.error.bind(appLogger)
    appLogger.info = (...args: unknown[]) => {
      logChunkMessages.push(JSON.stringify(args))
      origInfo(...args)
    }
    appLogger.warn = (...args: unknown[]) => {
      logChunkMessages.push(JSON.stringify(args))
      origWarn(...args)
    }
    appLogger.error = (...args: unknown[]) => {
      logChunkMessages.push(JSON.stringify(args))
      origError(...args)
    }
    cleanup(() => {
      appLogger.info = origInfo
      appLogger.warn = origWarn
      appLogger.error = origError
    })

    const saved = await settingsService.save(
      { userId: admin.id, via: 'admin' },
      {
        transport: 'smtp',
        host: 'smtp.example.test',
        port: 587,
        user: 'mailer',
        secret: rawSecret,
        fromName: 'Agento Security',
        fromAddress: 'security@agento.test',
      }
    )

    assert.equal(saved.configured, true)
    if (saved.configured) {
      assert.equal(saved.hasSecret, true)
      assert.equal(saved.host, 'smtp.example.test')
    }
    assert.isFalse(JSON.stringify(saved).includes(rawSecret), 'public save result leaked secret')

    const readBack = await settingsService.getSettings()
    assert.isFalse(JSON.stringify(readBack).includes(rawSecret), 'getSettings leaked secret')

    const row = await InstanceSetting.findOrFail('mail')
    assert.isNotNull(row.secretValueEncrypted)
    assert.isFalse(
      row.secretValueEncrypted!.toString('utf8').includes(rawSecret),
      'secret stored in plaintext'
    )
    assert.isFalse(JSON.stringify(row.value).includes(rawSecret), 'secret stored in jsonb value')

    for (const line of logChunkMessages) {
      assert.isFalse(line.includes(rawSecret), 'logger output leaked mail secret')
    }

    const logRows = await ActivityLog.query().where('user_id', admin.id)
    assert.lengthOf(logRows, 1)
    assert.equal(logRows[0].action, 'settings.mail_updated')
    assert.equal(logRows[0].decisionSource, 'user')
    assert.equal(logRows[0].result, 'success')
  })

  test('AC3: MAIL_* environment variables win over database settings', async ({
    assert,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Env Admin',
      email: 'admin-ac3@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    let envState: Record<string, unknown> = {}
    const restoreEnv = settingsService.setEnvReaderForTesting(() => envState)
    cleanup(restoreEnv)

    await settingsService.save(
      { userId: admin.id, via: 'admin' },
      {
        transport: 'smtp',
        host: 'db-smtp.example.test',
        port: 587,
        fromName: 'DB Sender',
        fromAddress: 'db@agento.test',
      }
    )

    envState = {
      transport: 'resend',
      fromName: 'Env Sender',
      fromAddress: 'env@agento.test',
      secret: 're_env_key',
    }

    const active = await settingsService.getSettings()
    assert.equal(active.configured, true)
    if (active.configured) {
      assert.equal(active.source, 'env')
      assert.equal(active.transport, 'resend')
      assert.equal(active.fromAddress, 'env@agento.test')
    }
  })

  test('AC4: changing settings takes effect on the next send without a restart', async ({
    assert,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Dynamic Admin',
      email: 'admin-ac4@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)

    const fake = mail.fake()

    await settingsService.save(
      { userId: admin.id, via: 'admin' },
      {
        transport: 'smtp',
        host: 'first.example.test',
        port: 587,
        fromName: 'First Sender',
        fromAddress: 'first@agento.test',
      }
    )
    await mailService.send({ to: 'user@k011-test.local', messageKey: 'test', locale: 'en' })

    await settingsService.save(
      { userId: admin.id, via: 'admin' },
      {
        transport: 'smtp',
        host: 'second.example.test',
        port: 587,
        fromName: 'Second Sender',
        fromAddress: 'second@agento.test',
      }
    )
    await mailService.send({ to: 'user@k011-test.local', messageKey: 'test', locale: 'en' })

    const sent = fake.messages.sent()
    assert.lengthOf(sent, 2)
    sent[0].assertFrom('first@agento.test', 'First Sender')
    sent[1].assertFrom('second@agento.test', 'Second Sender')
  })

  test('AC5: MailService.queue inside a rolled-back transaction sends nothing; committed transaction sends once from outbound queue', async ({
    assert,
    cleanup,
  }) => {
    const user = await User.create({
      fullName: 'Queue User',
      email: 'queue-user@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({
      transport: 'resend',
      fromName: 'Agento',
      fromAddress: 'no-reply@agento.test',
      secret: 're_test_key',
    }))
    cleanup(restoreEnv)

    const fake = mail.fake()
    const queue = await app.container.make('queue')
    await queue.startWorkers(['outbound'])
    cleanup(async () => {
      await queue.stopWorkers()
    })

    // 1. Rollback -> zero outbox rows, zero emails sent
    await assert.rejects(async () => {
      await db.transaction(async (trx) => {
        await mailService.queue(user.id, 'test', {}, trx)
        throw new Error('Abort caller transaction')
      })
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    fake.messages.assertNoneSent()

    // 2. Commit -> enqueued on `outbound`, processed once
    await db.transaction(async (trx) => {
      const outboxId = await mailService.queue(user.id, 'test', {}, trx)
      assert.isString(outboxId)
      const row = await trx.from('outbox').where('id', outboxId!).first()
      assert.equal(row.queue, 'outbound')
      assert.equal(row.job_name, 'mail.send')
      // Payload holds userId + messageKey + params only (no email addresses)
      assert.isFalse(JSON.stringify(row.payload).includes(user.email))
    })

    await waitUntil(() => fake.messages.sent().length === 1)
    fake.messages.assertSentCount(1)
    fake.messages.assertSent({ to: user.email })
  })

  test('AC6: email renders in the user language, RTL in Arabic and LTR in English, with no hardcoded text', async ({
    assert,
    cleanup,
  }) => {
    const user = await User.create({
      fullName: 'Arabic User',
      email: 'arabic-user@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({
      transport: 'resend',
      fromName: 'Agento',
      fromAddress: 'no-reply@agento.test',
      secret: 're_test_key',
    }))
    cleanup(restoreEnv)

    const origFind = UserRecipientService.prototype.findRecipientById
    let currentLocale = 'ar'
    UserRecipientService.prototype.findRecipientById = async function (id: string) {
      const base = await origFind.call(this, id)
      return base ? { ...base, locale: currentLocale, timezone: 'Africa/Cairo' } : null
    }
    cleanup(() => {
      UserRecipientService.prototype.findRecipientById = origFind
    })

    const fake = mail.fake()

    await mailService.deliverForUser(user.id, 'test')
    currentLocale = 'en'
    await mailService.deliverForUser(user.id, 'test')

    const sent = fake.messages.sent()
    assert.lengthOf(sent, 2)

    const arHtml = String(sent[0].nodeMailerMessage.html ?? '')
    assert.include(arHtml, '<html lang="ar" dir="rtl">')
    assert.include(arHtml, 'إعدادات البريد تعمل بنجاح')
    assert.include(arHtml, 'فتح لوحة التحكم')
    assert.include(arHtml, '/dashboard')

    const enHtml = String(sent[1].nodeMailerMessage.html ?? '')
    assert.include(enHtml, '<html lang="en" dir="ltr">')
    assert.include(enHtml, 'Mail settings are working')
    assert.include(enHtml, 'Open dashboard')
  })

  test('AC7: with no mail settings anywhere, queueing an email does not fail the caller and logs a warning', async ({
    assert,
    cleanup,
  }) => {
    const user = await User.create({
      fullName: 'No Mail User',
      email: 'nomail@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)

    const warnings: Array<{ payload: unknown; msg: unknown }> = []
    const appLogger = logger.use('app') as unknown as {
      warn: (payload: unknown, msg?: unknown) => void
    }
    const origWarn = appLogger.warn.bind(appLogger)
    appLogger.warn = (payload: unknown, msg?: unknown) => {
      warnings.push({ payload, msg })
    }
    cleanup(() => {
      appLogger.warn = origWarn
    })

    let result: string | null = 'initial'
    await db.transaction(async (trx) => {
      result = await mailService.queue(user.id, 'test', {}, trx)
    })

    assert.isNull(result)
    assert.lengthOf(warnings, 1)
  })

  test('AC8: a failed send is retried and a final failure is logged with userId and messageKey only', async ({
    assert,
    cleanup,
  }) => {
    const user = await User.create({
      fullName: 'Retry User',
      email: 'retry-user@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({
      transport: 'smtp',
      host: 'smtp.example.test',
      port: 587,
      fromName: 'Agento',
      fromAddress: 'no-reply@agento.test',
      secret: 'top-secret-key-888',
    }))
    cleanup(restoreEnv)

    let attempts = 0
    const restoreTransport = mailService.setTransportFactoryForTesting(() => ({
      async send() {
        attempts++
        throw new Error('SMTP connection refused')
      },
    }))
    cleanup(restoreTransport)

    const errorLogs: Array<{ meta: unknown; msg: unknown }> = []
    const appLogger = logger.use('app') as unknown as {
      error: (meta: unknown, msg?: unknown) => void
    }
    const origError = appLogger.error.bind(appLogger)
    appLogger.error = (meta: unknown, msg?: unknown) => {
      errorLogs.push({ meta, msg })
    }
    cleanup(() => {
      appLogger.error = origError
    })

    const queue = await app.container.make('queue')
    const outboundQueue = queue.getQueue('outbound')
    await queue.startWorkers(['outbound'])
    cleanup(async () => {
      await queue.stopWorkers()
    })

    // Enqueue directly with 2 max attempts and short backoff so retry + final failure complete quickly
    await outboundQueue.add(
      'mail.send',
      { v: 1, data: { userId: user.id, messageKey: 'test', params: {} } },
      { attempts: 2, backoff: { type: 'fixed', delay: 50 } }
    )

    await waitUntil(() => errorLogs.length >= 1, 5_000)

    assert.equal(attempts, 2)
    const finalLog = errorLogs.find((entry) =>
      String(entry.msg).includes('System email send failed after all retry attempts')
    )
    assert.isDefined(finalLog)
    assert.deepEqual(finalLog?.meta, {
      userId: user.id,
      messageKey: 'test',
    })
    assert.isFalse(JSON.stringify(finalLog).includes(user.email))
    assert.isFalse(JSON.stringify(finalLog).includes('top-secret-key-888'))
  })

  test('AC9: sendTest reports success, or the transport error with the secret stripped', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const mailService = await app.container.make(MailService)
    const rawSecret = 'sk_live_SensitiveMailToken42'

    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({
      transport: 'resend',
      fromName: 'Agento',
      fromAddress: 'no-reply@agento.test',
      secret: rawSecret,
    }))
    cleanup(restoreEnv)

    let shouldFail = false
    const restoreTransport = mailService.setTransportFactoryForTesting(() => ({
      async send(message) {
        if (shouldFail) {
          throw new Error(`401 Unauthorized for key ${rawSecret} against provider`)
        }
        return new MailResponse(
          'ok-1',
          { from: 'no-reply@agento.test', to: ['probe@k011-test.local'] },
          message
        )
      },
    }))
    cleanup(restoreTransport)

    const okResult = await mailService.sendTest('probe@k011-test.local', 'en')
    assert.deepEqual(okResult, { ok: true })

    shouldFail = true
    const failResult = await mailService.sendTest('probe@k011-test.local', 'en')
    assert.equal(failResult.ok, false)
    if (!failResult.ok) {
      assert.isFalse(failResult.error.includes(rawSecret), 'sendTest error leaked the secret')
      assert.include(failResult.error, '[REDACTED]')
    }
  })

  test('K011-R1: saving smtp settings without a host fails validation and writes nothing', async ({
    assert,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Mail Admin R1',
      email: 'admin-r1@k011-test.local',
      password: 'secret-password',
    })
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)

    await assert.rejects(async () => {
      await settingsService.save(
        { userId: admin.id, via: 'admin' },
        {
          transport: 'smtp',
          fromName: 'Agento Security',
          fromAddress: 'security@agento.test',
        }
      )
    }, errors.E_VALIDATION_ERROR)

    assert.isNull(await InstanceSetting.find('mail'))
    const logRows = await ActivityLog.query().where('user_id', admin.id)
    assert.lengthOf(logRows, 0)
  })
})
