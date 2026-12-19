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

const DASH_TOKEN = 'dashboard-bot-token-functional'
const DASH_SECRET = 'dashboard-webhook-secret-functional'
const ENV_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'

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

async function holdOutboxRowsPending(): Promise<() => void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  return () => {
    queue.enqueue = originalEnqueue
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

test.group('Telegram dashboard config (K060)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const config = await app.container.make(TelegramConfigService)
    config.clearCache()
  })

  test('AC1/AC3: admin page shows presence only; saving the secret rekeys webhook verification without a restart', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const admin = await makeAdmin('tg-dash-admin@test.local')
      const session = await authSessionFor(admin)
      await makeLinkedUser('tg-dash-linked@test.local', '880001')

      const page = await client.get('/admin/channels').withSession(session).withInertia()
      page.assertStatus(200)
      page.assertInertiaComponent('admin/channels')
      assert.isFalse(page.inertiaProps.hasBotToken)
      // .env.test sets TELEGRAM_WEBHOOK_SECRET, so the secret resolves from env.
      assert.isTrue(page.inertiaProps.hasWebhookSecret)
      assert.equal(page.inertiaProps.webhookSecretSource, 'env')
      assert.property(page.inertiaProps, 'webhookUrl')

      const save = await client
        .patch('/admin/channels')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })
        .redirects(0)
      save.assertStatus(302)

      const row = await InstanceSetting.findByOrFail('key', 'telegram')
      assert.isNotNull(row.secretValueEncrypted)
      const encrypted = (row.secretValueEncrypted ?? Buffer.alloc(0)).toString('utf8')
      assert.notInclude(encrypted, DASH_TOKEN)
      assert.notInclude(encrypted, DASH_SECRET)

      const after = await client.get('/admin/channels').withSession(session).withInertia()
      after.assertStatus(200)
      assert.isTrue(after.inertiaProps.hasBotToken)
      assert.equal(after.inertiaProps.botTokenSource, 'dashboard')
      const serialized = JSON.stringify(after.inertiaProps)
      assert.notInclude(serialized, DASH_TOKEN)
      assert.notInclude(serialized, DASH_SECRET)

      // The webhook now verifies against the dashboard secret only.
      const envSecretAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, ENV_SECRET)
        .json(textUpdate(880001, 7101))
        .redirects(0)
      envSecretAttempt.assertStatus(401)

      const dashSecretAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, DASH_SECRET)
        .json(textUpdate(880001, 7102))
        .redirects(0)
      dashSecretAttempt.assertStatus(200)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.config_saved')
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
      assert.notInclude(JSON.stringify(activity.params), DASH_SECRET)
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC1: clearing the dashboard values falls back to the env secret', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const admin = await makeAdmin('tg-dash-clear@test.local')
      const session = await authSessionFor(admin)
      await makeLinkedUser('tg-dash-clear-linked@test.local', '880002')

      await client
        .patch('/admin/channels')
        .withSession(session)
        .withCsrfToken()
        .form({ botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })
        .redirects(0)

      const clear = await client
        .post('/admin/channels/clear')
        .withSession(session)
        .withCsrfToken()
        .form({ clear: 'true' })
        .redirects(0)
      clear.assertStatus(302)
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))

      const dashAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, DASH_SECRET)
        .json(textUpdate(880002, 7201))
        .redirects(0)
      dashAttempt.assertStatus(401)

      const envAttempt = await client
        .post('/telegram/webhook')
        .header(SECRET_HEADER, ENV_SECRET)
        .json(textUpdate(880002, 7202))
        .redirects(0)
      envAttempt.assertStatus(200)
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC2: test connection flashes the bot username on success and a localized error on failure', async ({
    assert,
    client,
    swap,
  }) => {
    const admin = await makeAdmin('tg-dash-test@test.local')
    const session = await authSessionFor(admin)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)

    await client
      .patch('/admin/channels')
      .withSession(session)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })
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

  test('admin Channels page and writes are instance_admin only (regular user 403)', async ({
    assert,
    client,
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

    const page = await client.get('/admin/channels').withSession(regularSession).withInertia()
    page.assertStatus(403)

    const save = await client
      .patch('/admin/channels')
      .withSession(regularSession)
      .withCsrfToken()
      .form({ botToken: DASH_TOKEN })
      .redirects(0)
    save.assertStatus(403)

    const testAttempt = await client
      .post('/admin/channels/test')
      .withSession(regularSession)
      .withCsrfToken()
      .redirects(0)
    testAttempt.assertStatus(403)

    const clearAttempt = await client
      .post('/admin/channels/clear')
      .withSession(regularSession)
      .withCsrfToken()
      .form({ clear: 'true' })
      .redirects(0)
    clearAttempt.assertStatus(403)

    assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
    assert.isDefined(adminSession)
  })
})
