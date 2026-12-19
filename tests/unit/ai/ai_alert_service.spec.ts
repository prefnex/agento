import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import AiAlertService from '#services/ai/ai_alert_service'
import ActivityService from '#services/activity/activity_service'
import ActivityLogRepository from '#repositories/activity/activity_log_repository'
import MailService from '#services/mail/mail_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import UserRecipientService from '#services/account/user_recipient_service'
import UserRepository from '#repositories/account/user_repository'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend' as const,
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

async function createUser(email: string, role: 'user' | 'instance_admin'): Promise<User> {
  return User.create({
    fullName: 'Alert Tester',
    email,
    password: 'secret-password',
    role,
    status: 'active',
    locale: 'en',
  })
}

test.group('AI exhaustion alerts (K037)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const settings = await app.container.make(MailSettingsService)
    settings.clearCache()
  })

  test('exhaustion writes activity entries and queued system mail for every instance admin only', async ({
    assert,
  }) => {
    const mailSettings = await app.container.make(MailSettingsService)
    const restoreEnv = mailSettings.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)

    try {
      const adminA = await createUser('alert-admin-a@test.local', 'instance_admin')
      const adminB = await createUser('alert-admin-b@test.local', 'instance_admin')
      const regular = await createUser('alert-regular@test.local', 'user')

      const service = new AiAlertService(
        new UserRecipientService(new UserRepository()),
        new ActivityService(new ActivityLogRepository()),
        await app.container.make(MailService)
      )

      await service.alertExhaustion({ userId: regular.id, capability: 'chat' })

      const logs = await ActivityLog.query().where('action', 'ai_gateway.exhausted')
      assert.lengthOf(logs, 2)
      assert.sameMembers(
        logs.map((log) => log.userId),
        [adminA.id, adminB.id]
      )
      for (const log of logs) {
        assert.equal(log.result, 'failed')
        assert.deepEqual(log.params, { capability: 'chat' })
      }

      // Outbox rows are deleted as soon as BullMQ accepts the job, so the
      // queued mail jobs themselves are the durable assertion here.
      const queue = (await app.container.make('queue')) as any
      const jobs = await queue
        .getQueue('outbound')
        .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
      const alertJobs = jobs
        .map((job: any) => job.data?.data)
        .filter(
          (payload: any) =>
            payload?.messageKey === 'ai_unavailable_alert' &&
            [adminA.id, adminB.id].includes(payload.userId)
        )
      assert.lengthOf(alertJobs, 2)
      assert.sameMembers(
        alertJobs.map((payload: any) => payload.userId),
        [adminA.id, adminB.id]
      )
      for (const payload of alertJobs) {
        assert.deepEqual(payload.params, { capability: 'chat' })
      }
    } finally {
      restoreEnv()
      mailSettings.clearCache()
    }
  })

  test('repeat exhaustion within the suppression window logs activity but queues no second mail (Q1)', async ({
    assert,
  }) => {
    const mailSettings = await app.container.make(MailSettingsService)
    const restoreEnv = mailSettings.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)

    try {
      const admin = await createUser('alert-suppress-admin@test.local', 'instance_admin')
      const regular = await createUser('alert-suppress-user@test.local', 'user')

      const service = new AiAlertService(
        new UserRecipientService(new UserRepository()),
        new ActivityService(new ActivityLogRepository()),
        await app.container.make(MailService)
      )

      await service.alertExhaustion({ userId: regular.id, capability: 'chat' })
      await service.alertExhaustion({ userId: regular.id, capability: 'chat' })

      const logs = await ActivityLog.query()
        .where('action', 'ai_gateway.exhausted')
        .where('user_id', admin.id)
      assert.lengthOf(logs, 2)

      const queue = (await app.container.make('queue')) as any
      const jobs = await queue
        .getQueue('outbound')
        .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
      const alertJobs = jobs
        .map((job: any) => job.data?.data)
        .filter(
          (payload: any) =>
            payload?.messageKey === 'ai_unavailable_alert' && payload.userId === admin.id
        )
      assert.lengthOf(alertJobs, 1)
    } finally {
      restoreEnv()
      mailSettings.clearCache()
    }
  })
})
