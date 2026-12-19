import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'
import TelegramConfigService, {
  type TelegramEnvOverrides,
} from '#services/channels/telegram_config_service'
import type { Actor } from '#services/actor'

const DASH_TOKEN = 'dashboard-bot-token-1234567890'
const DASH_SECRET = 'dashboard-webhook-secret'
const ENV_TOKEN = 'env-bot-token'
const ENV_SECRET = 'env-webhook-secret'

class FakeProbe extends TelegramBotProbe {
  calls: string[] = []
  username: string | null = 'dash_bot'
  failure: TelegramProbeError | null = null

  async getMe(token: string): Promise<{ username: string | null }> {
    this.calls.push(token)
    if (this.failure) {
      throw this.failure
    }
    return { username: this.username }
  }
}

const ENV_BASE: TelegramEnvOverrides = {
  botToken: ENV_TOKEN,
  webhookSecret: ENV_SECRET,
  botUsername: 'env_bot',
  appUrl: 'https://example.test/',
}

async function makeAdmin(): Promise<Actor> {
  const user = await User.create({
    fullName: 'TG Admin',
    email: `tg-config-${Date.now()}-${Math.random()}@test.local`,
    password: 'secret-password',
    role: 'instance_admin',
    status: 'active',
    locale: 'en',
  })
  return { userId: user.id, via: 'admin' }
}

test.group('Telegram config service (K060)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const config = await app.container.make(TelegramConfigService)
    config.clearCache()
  })

  test('AC1: resolution is dashboard > env > null, and clear falls back to env', async ({
    assert,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ENV_BASE)
    try {
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.equal(await config.getWebhookSecret(), ENV_SECRET)

      await config.saveFromAdmin(actor, { botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })
      assert.equal(await config.getBotToken(), DASH_TOKEN)
      assert.equal(await config.getWebhookSecret(), DASH_SECRET)

      const status = await config.getPublicStatus()
      assert.equal(status.botTokenSource, 'dashboard')
      assert.equal(status.webhookSecretSource, 'dashboard')
      assert.equal(status.webhookUrl, 'https://example.test/telegram/webhook')

      await config.saveFromAdmin(actor, { clear: true })
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.equal(await config.getWebhookSecret(), ENV_SECRET)
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
    } finally {
      restore()
    }
  })

  test('AC1: null when neither dashboard nor env provide a value; fields resolve independently', async ({
    assert,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    try {
      assert.isNull(await config.getBotToken())
      assert.isNull(await config.getWebhookSecret())

      // Only the token is saved: the secret still falls back to env.
      const restoreEnv = config.setEnvReaderForTesting(() => ({ webhookSecret: ENV_SECRET }))
      try {
        await config.saveFromAdmin(actor, { botToken: DASH_TOKEN })
        assert.equal(await config.getBotToken(), DASH_TOKEN)
        assert.equal(await config.getWebhookSecret(), ENV_SECRET)
      } finally {
        restoreEnv()
      }
    } finally {
      restore()
    }
  })

  test('AC3: stored secret is encrypted and never appears in the row value, public status, or activity', async ({
    assert,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    try {
      await config.saveFromAdmin(actor, { botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })

      const row = await InstanceSetting.findByOrFail('key', 'telegram')
      assert.isNotNull(row.secretValueEncrypted)
      const encrypted = (row.secretValueEncrypted ?? Buffer.alloc(0)).toString('utf8')
      assert.notInclude(encrypted, DASH_TOKEN)
      assert.notInclude(encrypted, DASH_SECRET)
      assert.notInclude(JSON.stringify(row.value), DASH_TOKEN)
      assert.notInclude(JSON.stringify(row.value), DASH_SECRET)

      const serialized = JSON.stringify(await config.getPublicStatus())
      assert.notInclude(serialized, DASH_TOKEN)
      assert.notInclude(serialized, DASH_SECRET)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.config_saved')
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
      assert.notInclude(JSON.stringify(activity.params), DASH_SECRET)
      assert.deepEqual(activity.params, { hasBotToken: true, hasWebhookSecret: true })
    } finally {
      restore()
    }
  })

  test('blank save fields keep the stored values (rotate semantics)', async ({ assert }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    try {
      await config.saveFromAdmin(actor, { botToken: DASH_TOKEN, webhookSecret: DASH_SECRET })
      await config.saveFromAdmin(actor, { botToken: '   ', webhookSecret: 'rotated-secret' })

      assert.equal(await config.getBotToken(), DASH_TOKEN)
      assert.equal(await config.getWebhookSecret(), 'rotated-secret')
    } finally {
      restore()
    }
  })

  test('AC2: testConnection success returns and caches the bot username', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    try {
      await config.saveFromAdmin(actor, { botToken: DASH_TOKEN })

      const result = await config.testConnection(actor)
      assert.deepEqual(result, { ok: true, username: 'dash_bot' })
      assert.deepEqual(probe.calls, [DASH_TOKEN])

      const status = await config.getPublicStatus()
      assert.equal(status.botUsername, 'dash_bot')
      assert.equal(status.connectionStatus, 'ok')

      const activity = await ActivityLog.findByOrFail('action', 'telegram.connection_tested')
      assert.deepEqual(activity.params, { result: 'ok' })
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
    } finally {
      restore()
    }
  })

  test('AC2: testConnection maps probe failures to localized reasons and records fail', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    probe.failure = new TelegramProbeError('invalid_token')
    swap(TelegramBotProbe, probe)
    try {
      await config.saveFromAdmin(actor, { botToken: DASH_TOKEN })

      const badToken = await config.testConnection(actor)
      assert.deepEqual(badToken, { ok: false, reason: 'invalid_token' })
      const failedStatus = await config.getPublicStatus()
      assert.equal(failedStatus.connectionStatus, 'failed')

      probe.failure = new TelegramProbeError('network')
      const network = await config.testConnection(actor)
      assert.deepEqual(network, { ok: false, reason: 'network' })
    } finally {
      restore()
    }
  })

  test('AC2: testConnection without any token is not_configured and never probes', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    try {
      const result = await config.testConnection(actor)
      assert.deepEqual(result, { ok: false, reason: 'not_configured' })
      assert.deepEqual(probe.calls, [])
    } finally {
      restore()
    }
  })

  test('R3a: changing the bot token drops the cached username/status', async ({ assert, swap }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    try {
      await config.saveFromAdmin(actor, { botToken: 'token-one' })
      const tested = await config.testConnection(actor)
      assert.deepEqual(tested, { ok: true, username: 'dash_bot' })

      const before = await config.getPublicStatus()
      assert.equal(before.botUsername, 'dash_bot')
      assert.equal(before.connectionStatus, 'ok')

      await config.saveFromAdmin(actor, { botToken: 'token-two' })
      const after = await config.getPublicStatus()
      assert.isNull(after.botUsername)
      assert.isNull(after.connectionStatus)
      assert.equal(await config.getBotToken(), 'token-two')
    } finally {
      restore()
    }
  })

  test('R3c: an override test against an existing saved row does not overwrite cached username/status', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    probe.username = 'saved_bot'
    swap(TelegramBotProbe, probe)
    try {
      await config.saveFromAdmin(actor, { botToken: 'saved-token' })
      const saved = await config.testConnection(actor)
      assert.deepEqual(saved, { ok: true, username: 'saved_bot' })

      probe.username = 'override_bot'
      const overridden = await config.testConnection(actor, 'other-token')
      assert.deepEqual(overridden, { ok: true, username: 'override_bot' })

      const status = await config.getPublicStatus()
      assert.equal(status.botUsername, 'saved_bot')
      assert.equal(status.connectionStatus, 'ok')
      assert.equal(await config.getBotToken(), 'saved-token')
    } finally {
      restore()
    }
  })

  test('testConnection token override is in-memory only (not persisted as config)', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({}))
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    try {
      const result = await config.testConnection(actor, 'unsaved-typed-token')
      assert.deepEqual(result, { ok: true, username: 'dash_bot' })
      assert.deepEqual(probe.calls, ['unsaved-typed-token'])
      assert.isNull(await config.getBotToken())
      // The unsaved token's username is not attributed to saved config.
      const status = await config.getPublicStatus()
      assert.isNull(status.botUsername)
    } finally {
      restore()
    }
  })
})
