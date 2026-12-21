import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'
import TelegramWebhookClient, {
  TelegramWebhookError,
  type TelegramWebhookInfo,
} from '#contracts/telegram_webhook_client'

const DASH_TOKEN = 'dashboard-bot-token-functional'
const ENV_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/

class FakeProbe extends TelegramBotProbe {
  username: string | null = 'dash_functional_bot'
  failure: TelegramProbeError | null = null

  async getMe(): Promise<{ username: string | null }> {
    if (this.failure) {
      throw this.failure
    }
    return { username: this.username }
  }
}

class FakeWebhookClient extends TelegramWebhookClient {
  setCalls: Array<{ token: string; url: string; secretToken: string }> = []
  deleteCalls: string[] = []
  setFailure: TelegramWebhookError | null = null
  deleteFailure: TelegramWebhookError | null = null
  infoFailure: TelegramWebhookError | null = null
  info: TelegramWebhookInfo = {
    url: null,
    pendingUpdateCount: 0,
    lastErrorMessage: null,
    lastErrorAt: null,
  }

  async setWebhook(token: string, options: { url: string; secretToken: string }): Promise<void> {
    this.setCalls.push({ token, url: options.url, secretToken: options.secretToken })
    if (this.setFailure) {
      throw this.setFailure
    }
  }

  async deleteWebhook(token: string): Promise<void> {
    this.deleteCalls.push(token)
    if (this.deleteFailure) {
      throw this.deleteFailure
    }
  }

  async getWebhookInfo(): Promise<TelegramWebhookInfo> {
    if (this.infoFailure) {
      throw this.infoFailure
    }
    return this.info
  }
}

/** Instance admins funnel to 2FA setup under the mandate (ACC-08). */
async function enableTwoFactor(user: User): Promise<void> {
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

async function authSessionFor(user: User) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function makeAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'TG Admin',
    email,
    password: 'secret-password',
    role: 'instance_admin',
    status: 'active',
    locale: 'en',
  })
  await enableTwoFactor(admin)
  return admin
}

async function makeLinkedUser(email: string, externalId: string): Promise<void> {
  const user = await User.create({
    fullName: 'Linked User',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
  await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Linked User',
    notificationsEnabled: true,
    approvalsEnabled: true,
  })
}

async function holdOutboxRowsPending(): Promise<(() => void) | null> {
  try {
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = async () => {
      throw new Error('test hold: keep the outbox row pending')
    }
    return () => {
      queue.enqueue = originalEnqueue
    }
  } catch {
    return null
  }
}

function textUpdate(externalUserId: number, messageId: number) {
  return {
    update_id: 910000000 + messageId,
    message: {
      message_id: messageId,
      from: { id: externalUserId, is_bot: false, first_name: 'Omar', last_name: 'Test' },
      chat: { id: externalUserId, type: 'private' },
      date: 1797638000,
      text: 'hello assistant',
    },
  }
}

test.group('Telegram dashboard config (K080)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const config = await app.container.make(TelegramConfigService)
    config.clearCache()
  })

  test('connect: one-click flow registers the webhook with a generated secret and saves encrypted', async ({
    assert,
    client,
    swap,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const admin = await makeAdmin('tg-dash-admin@test.local')
      const session = await authSessionFor(admin)
      await makeLinkedUser('tg-dash-linked@test.local', '880001')
      const webhook = new FakeWebhookClient()
      swap(TelegramBotProbe, new FakeProbe())
      swap(TelegramWebhookClient, webhook)

      const page = await client.get('/admin/channels').withSession(session).withInertia()
      page.assertStatus(200)
      page.assertInertiaComponent('admin/channels')
      assert.isFalse(page.inertiaProps.configured)
      assert.equal(page.inertiaProps.mode, 'webhook')
      assert.isNull(page.inertiaProps.webhook)
      assert.isNull(page.inertiaProps.webhookError)
      assert.property(page.inertiaProps, 'webhookUrl')

      const connect = await client
        .post('/admin/channels/telegram/connect')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN })
        .redirects(0)
      connect.assertStatus(302)
      assert.equal(
        connect.flashMessage('success'),
        'Telegram connected. The webhook was registered automatically.'
      )

      assert.lengthOf(webhook.setCalls, 1)
      assert.equal(webhook.setCalls[0].token, DASH_TOKEN)
      assert.include(webhook.setCalls[0].url, '/telegram/webhook')
      const secret = webhook.setCalls[0].secretToken
      assert.match(secret, SECRET_SHAPE)

      const row = await InstanceSetting.findByOrFail('key', 'telegram')
      assert.isNotNull(row.secretValueEncrypted)
      const encrypted = (row.secretValueEncrypted ?? Buffer.alloc(0)).toString('utf8')
      assert.notInclude(encrypted, DASH_TOKEN)
      assert.notInclude(encrypted, secret)
      assert.notInclude(JSON.stringify(row.value), DASH_TOKEN)
      assert.notInclude(JSON.stringify(row.value), secret)

      webhook.info = {
        url: webhook.setCalls[0].url,
        pendingUpdateCount: 3,
        lastErrorMessage: 'Connection reset by peer',
        lastErrorAt: new Date('2026-01-02T03:04:05.000Z'),
      }
      const after = await client.get('/admin/channels').withSession(session).withInertia()
      after.assertStatus(200)
      assert.isTrue(after.inertiaProps.configured)
      assert.equal(after.inertiaProps.botTokenSource, 'dashboard')
      assert.equal(after.inertiaProps.botUsername, 'dash_functional_bot')
      assert.equal(after.inertiaProps.webhook?.registeredUrl, webhook.setCalls[0].url)
      assert.isTrue(after.inertiaProps.webhook?.matchesAppUrl)
      assert.equal(after.inertiaProps.webhook?.pendingUpdateCount, 3)
      assert.equal(after.inertiaProps.webhook?.lastErrorMessage, 'Connection reset by peer')
      assert.equal(after.inertiaProps.webhook?.lastErrorAt, '2026-01-02T03:04:05.000Z')
      const serialized = JSON.stringify(after.inertiaProps)
      assert.notInclude(serialized, DASH_TOKEN)
      assert.notInclude(serialized, secret)

      const wrongSecret = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, 'wrong-secret')
        .json(textUpdate(880001, 7101))
        .redirects(0)
      wrongSecret.assertStatus(401)

      const rightSecret = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, secret)
        .json(textUpdate(880001, 7102))
        .redirects(0)
      rightSecret.assertStatus(200)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.connected')
      assert.deepEqual(activity.params, { mode: 'webhook' })
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
      assert.notInclude(JSON.stringify(activity.params), secret)
    } finally {
      releaseOutboxHold?.()
    }
  })

  test('connect with invalid token: localized error, nothing saved, setWebhook NOT called', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-invalid@test.local')
    const session = await authSessionFor(admin)
    const probe = new FakeProbe()
    probe.failure = new TelegramProbeError('invalid_token')
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, webhook)

    const connect = await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    connect.assertStatus(302)
    assert.equal(
      connect.flashMessage('error'),
      'Telegram rejected this token. Check it and try again.'
    )
    assert.lengthOf(webhook.setCalls, 0)
    assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
  })

  test('connect rejected by Telegram (400 non-HTTPS): localized error + Telegram description, nothing saved', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-rejected@test.local')
    const session = await authSessionFor(admin)
    const webhook = new FakeWebhookClient()
    webhook.setFailure = new TelegramWebhookError('rejected', {
      description: 'Bad Request: bad webhook: HTTPS url must be provided',
    })
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)

    const connect = await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    connect.assertStatus(302)
    const message = String(connect.flashMessage('error') ?? '')
    assert.include(message, 'Telegram rejected the webhook registration:')
    assert.include(message, 'Bad Request: bad webhook: HTTPS url must be provided')
    assert.notInclude(message, DASH_TOKEN)
    assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
  })

  test('rotate secret: new secret registered, old secret rejected, new secret accepted', async ({
    assert,
    client,
    swap,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const admin = await makeAdmin('tg-dash-rotate@test.local')
      const session = await authSessionFor(admin)
      await makeLinkedUser('tg-dash-rotate-linked@test.local', '880003')
      const webhook = new FakeWebhookClient()
      swap(TelegramBotProbe, new FakeProbe())
      swap(TelegramWebhookClient, webhook)

      await client
        .post('/admin/channels/telegram/connect')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN })
        .redirects(0)
      const oldSecret = webhook.setCalls[0].secretToken

      const rotate = await client
        .post('/admin/channels/telegram/rotate-secret')
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
      rotate.assertStatus(302)
      assert.lengthOf(webhook.setCalls, 2)
      const newSecret = webhook.setCalls[1].secretToken
      assert.match(newSecret, SECRET_SHAPE)
      assert.notEqual(newSecret, oldSecret)

      const oldAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, oldSecret)
        .json(textUpdate(880003, 7301))
        .redirects(0)
      oldAttempt.assertStatus(401)

      const newAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, newSecret)
        .json(textUpdate(880003, 7302))
        .redirects(0)
      newAttempt.assertStatus(200)
    } finally {
      releaseOutboxHold?.()
    }
  })

  test('re-register webhook: calls setWebhook with the resolved token and stored secret', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-reregister@test.local')
    const session = await authSessionFor(admin)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)

    await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    const storedSecret = webhook.setCalls[0].secretToken

    const reregister = await client
      .post('/admin/channels/telegram/reregister')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    reregister.assertStatus(302)
    assert.lengthOf(webhook.setCalls, 2)
    assert.equal(webhook.setCalls[1].token, DASH_TOKEN)
    assert.equal(webhook.setCalls[1].secretToken, storedSecret)
  })

  test('disconnect: deletes the webhook, removes the dashboard row, falls back to env', async ({
    assert,
    client,
    swap,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const admin = await makeAdmin('tg-dash-disconnect@test.local')
      const session = await authSessionFor(admin)
      await makeLinkedUser('tg-dash-disconnect-linked@test.local', '880004')
      const webhook = new FakeWebhookClient()
      swap(TelegramBotProbe, new FakeProbe())
      swap(TelegramWebhookClient, webhook)

      await client
        .post('/admin/channels/telegram/connect')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN })
        .redirects(0)
      const secret = webhook.setCalls[0].secretToken

      const disconnect = await client
        .post('/admin/channels/telegram/disconnect')
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
      disconnect.assertStatus(302)
      assert.deepEqual(webhook.deleteCalls, [DASH_TOKEN])
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))

      const dashAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, secret)
        .json(textUpdate(880004, 7401))
        .redirects(0)
      dashAttempt.assertStatus(401)

      const envAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, ENV_SECRET)
        .json(textUpdate(880004, 7402))
        .redirects(0)
      envAttempt.assertStatus(200)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.disconnected')
      assert.deepEqual(activity.params, { webhookDeleted: true })
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
      assert.notInclude(JSON.stringify(activity.params), secret)
    } finally {
      releaseOutboxHold?.()
    }
  })

  test('disconnect: network failure on deleteWebhook still disconnects and flashes a warning', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-disconnect-net@test.local')
    const session = await authSessionFor(admin)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)

    await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)

    webhook.deleteFailure = new TelegramWebhookError('network')
    const disconnect = await client
      .post('/admin/channels/telegram/disconnect')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    disconnect.assertStatus(302)
    const message = String(disconnect.flashMessage('success') ?? '')
    assert.include(message, 'Telegram disconnected.')
    assert.include(message, 'Could not reach Telegram to remove the webhook.')
    assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
  })

  test('connected status exposes a webhook mismatch from getWebhookInfo', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-mismatch@test.local')
    const session = await authSessionFor(admin)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)

    await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)

    webhook.info = {
      url: 'https://elsewhere.example.test/telegram/webhook',
      pendingUpdateCount: 1,
      lastErrorMessage: null,
      lastErrorAt: null,
    }
    const page = await client.get('/admin/channels').withSession(session).withInertia()
    page.assertStatus(200)
    assert.equal(page.inertiaProps.webhook?.registeredUrl, webhook.info.url)
    assert.isFalse(page.inertiaProps.webhook?.matchesAppUrl)
    assert.equal(page.inertiaProps.webhook?.pendingUpdateCount, 1)
  })

  test('test connection flashes the bot username on success and a localized error on failure', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-test@test.local')
    const session = await authSessionFor(admin)
    const probe = new FakeProbe()
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, webhook)

    await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)

    const ok = await client
      .post('/admin/channels/test')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    ok.assertStatus(302)
    assert.include(String(ok.flashMessage('success') ?? ''), 'dash_functional_bot')

    const page = await client.get('/admin/channels').withSession(session).withInertia()
    assert.equal(page.inertiaProps.botUsername, 'dash_functional_bot')
    assert.equal(page.inertiaProps.connectionStatus, 'ok')

    probe.failure = new TelegramProbeError('invalid_token')
    const bad = await client
      .post('/admin/channels/test')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    bad.assertStatus(302)
    assert.equal(bad.flashMessage('error'), 'Telegram rejected this token. Check it and try again.')

    const tested = await ActivityLog.query().where('action', 'telegram.connection_tested')
    assert.lengthOf(tested, 2)
    assert.notInclude(JSON.stringify(tested.map((entry) => entry.params)), DASH_TOKEN)
  })

  test('telegramTestLimiter is applied to the Telegram-calling routes (429 after 10/min)', async ({
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-limiter@test.local')
    const session = await authSessionFor(admin)
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, new FakeWebhookClient())

    for (let attempt = 1; attempt <= 10; attempt++) {
      const response = await client
        .post('/admin/channels/telegram/connect')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN })
        .redirects(0)
      response.assertStatus(302)
    }

    const blocked = await client
      .post('/admin/channels/telegram/connect')
      .withSession(session)
      .withCsrfToken()
      .header('Accept', 'application/json')
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    blocked.assertStatus(429)
  })

  test('admin Channels page and writes are instance_admin only (regular user 403 on all routes)', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-gate-admin@test.local')
    const regular = await User.create({
      fullName: 'Regular',
      email: 'tg-dash-regular@test.local',
      password: 'secret-password',
      role: 'user',
      status: 'active',
      locale: 'en',
    })
    const regularSession = await authSessionFor(regular)
    const adminSession = await authSessionFor(admin)
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, new FakeWebhookClient())

    const page = await client.get('/admin/channels').withSession(regularSession).withInertia()
    page.assertStatus(403)

    for (const path of [
      '/admin/channels/telegram/connect',
      '/admin/channels/test',
      '/admin/channels/telegram/rotate-secret',
      '/admin/channels/telegram/reregister',
      '/admin/channels/telegram/disconnect',
    ]) {
      const attempt = await client
        .post(path)
        .withSession(regularSession)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN })
        .redirects(0)
      attempt.assertStatus(403)
    }

    const oldUpdate = await client
      .patch('/admin/channels')
      .withSession(adminSession)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    oldUpdate.assertStatus(404)

    const oldClear = await client
      .post('/admin/channels/clear')
      .withSession(adminSession)
      .withCsrfToken()
      .form({ clear: 'true' })
      .redirects(0)
    oldClear.assertStatus(404)

    assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
  })
})
