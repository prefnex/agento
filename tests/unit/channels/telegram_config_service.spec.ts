import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'
import TelegramWebhookClient, {
  TelegramWebhookError,
  type TelegramWebhookInfo,
} from '#contracts/telegram_webhook_client'
import TelegramConfigService, {
  type TelegramEnvOverrides,
} from '#services/channels/telegram_config_service'
import type { Actor } from '#services/actor'

const DASH_TOKEN = 'dashboard-bot-token-1234567890'
const ENV_TOKEN = 'env-bot-token'
const ENV_SECRET = 'env-webhook-secret'
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/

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

class FakeWebhookClient extends TelegramWebhookClient {
  setCalls: Array<{ token: string; url: string; secretToken: string }> = []
  deleteCalls: string[] = []
  infoCalls: string[] = []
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

  async getWebhookInfo(token: string): Promise<TelegramWebhookInfo> {
    this.infoCalls.push(token)
    if (this.infoFailure) {
      throw this.infoFailure
    }
    return this.info
  }
}

const WEBHOOK_ENV: TelegramEnvOverrides = {
  appUrl: 'https://example.test/',
  polling: false,
}
const POLLING_ENV: TelegramEnvOverrides = {
  appUrl: 'https://example.test/',
  polling: true,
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

test.group('Telegram config service (K080)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const config = await app.container.make(TelegramConfigService)
    config.clearCache()
  })

  test('connect (webhook): validates token, registers webhook with a 43-char base64url secret, saves encrypted', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const probe = new FakeProbe()
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, webhook)
    try {
      const result = await config.connect(actor, `  ${DASH_TOKEN}  `)
      assert.deepEqual(result, { ok: true, username: 'dash_bot', mode: 'webhook' })
      assert.deepEqual(probe.calls, [DASH_TOKEN])

      assert.lengthOf(webhook.setCalls, 1)
      assert.equal(webhook.setCalls[0].token, DASH_TOKEN)
      assert.equal(webhook.setCalls[0].url, 'https://example.test/telegram/webhook')
      const secret = webhook.setCalls[0].secretToken
      assert.match(secret, SECRET_SHAPE)
      assert.equal(await config.getWebhookSecret(), secret)
      assert.equal(await config.getBotToken(), DASH_TOKEN)

      const status = await config.getPublicStatus()
      assert.equal(status.botTokenSource, 'dashboard')
      assert.equal(status.mode, 'webhook')
      assert.equal(status.botUsername, 'dash_bot')
      assert.equal(status.connectionStatus, 'ok')

      const row = await InstanceSetting.findByOrFail('key', 'telegram')
      const encrypted = (row.secretValueEncrypted ?? Buffer.alloc(0)).toString('utf8')
      assert.notInclude(encrypted, DASH_TOKEN)
      assert.notInclude(encrypted, secret)
      assert.notInclude(JSON.stringify(row.value), DASH_TOKEN)
      assert.notInclude(JSON.stringify(row.value), secret)
      assert.notInclude(JSON.stringify(status), DASH_TOKEN)
      assert.notInclude(JSON.stringify(status), secret)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.connected')
      assert.deepEqual(activity.params, { mode: 'webhook' })
      assert.notInclude(JSON.stringify(activity.params), DASH_TOKEN)
      assert.notInclude(JSON.stringify(activity.params), secret)
    } finally {
      restore()
    }
  })

  test('connect with invalid token: nothing saved, setWebhook NOT called', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const probe = new FakeProbe()
    probe.failure = new TelegramProbeError('invalid_token')
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, webhook)
    try {
      const result = await config.connect(actor, DASH_TOKEN)
      assert.deepEqual(result, { ok: false, reason: 'invalid_token' })
      assert.lengthOf(webhook.setCalls, 0)
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
      assert.isNull(await config.getBotToken())
    } finally {
      restore()
    }
  })

  test('connect rejected by Telegram (400): localized reason + description, nothing saved', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    webhook.setFailure = new TelegramWebhookError('rejected', {
      description: 'Bad Request: bad webhook: HTTPS url must be provided',
    })
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      const result = await config.connect(actor, DASH_TOKEN)
      assert.deepEqual(result, {
        ok: false,
        reason: 'rejected',
        description: 'Bad Request: bad webhook: HTTPS url must be provided',
      })
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
      assert.isNull(await config.getBotToken())
    } finally {
      restore()
    }
  })

  test('connect with TELEGRAM_POLLING=true: saves without calling setWebhook, mode polling', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      assert.isTrue(config.isPollingMode())
      const result = await config.connect(actor, DASH_TOKEN)
      assert.deepEqual(result, { ok: true, username: 'dash_bot', mode: 'polling' })
      assert.lengthOf(webhook.setCalls, 0)
      assert.equal(await config.getBotToken(), DASH_TOKEN)
      assert.match((await config.getWebhookSecret()) ?? '', SECRET_SHAPE)

      const status = await config.getPublicStatus()
      assert.equal(status.mode, 'polling')
      assert.isNull(status.webhook)
      assert.isNull(status.webhookError)
      assert.lengthOf(webhook.infoCalls, 0)
    } finally {
      restore()
    }
  })

  test('connect with blank token: invalid_token, probe never called', async ({ assert, swap }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      const result = await config.connect(actor, '   ')
      assert.deepEqual(result, { ok: false, reason: 'invalid_token' })
      assert.deepEqual(probe.calls, [])
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
    } finally {
      restore()
    }
  })

  test('resolution is dashboard > env > null; disconnect (polling) falls back to env', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({
      ...POLLING_ENV,
      botToken: ENV_TOKEN,
      webhookSecret: ENV_SECRET,
    }))
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.equal(await config.getWebhookSecret(), ENV_SECRET)

      await config.connect(actor, DASH_TOKEN)
      assert.equal(await config.getBotToken(), DASH_TOKEN)
      assert.notEqual(await config.getWebhookSecret(), ENV_SECRET)

      const result = await config.disconnect(actor)
      assert.deepEqual(result, { ok: true, webhookDeleted: false, warning: null })
      assert.lengthOf(webhook.deleteCalls, 0)
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.equal(await config.getWebhookSecret(), ENV_SECRET)
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))

      const activity = await ActivityLog.findByOrFail('action', 'telegram.disconnected')
      assert.deepEqual(activity.params, { webhookDeleted: false })
    } finally {
      restore()
    }
  })

  test('rotateSecret: registers a new secret with Telegram and persists it; failure keeps the old secret', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      const oldSecret = await config.getWebhookSecret()
      assert.match(oldSecret ?? '', SECRET_SHAPE)

      const rotated = await config.rotateSecret(actor)
      assert.deepEqual(rotated, { ok: true, mode: 'webhook' })
      assert.lengthOf(webhook.setCalls, 2)
      const newSecret = webhook.setCalls[1].secretToken
      assert.match(newSecret, SECRET_SHAPE)
      assert.notEqual(newSecret, oldSecret)
      assert.equal(webhook.setCalls[1].token, DASH_TOKEN)
      assert.equal(webhook.setCalls[1].url, 'https://example.test/telegram/webhook')
      assert.equal(await config.getWebhookSecret(), newSecret)
      assert.equal(await config.getBotToken(), DASH_TOKEN)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.webhook_registered')
      assert.deepEqual(activity.params, { reason: 'rotate' })
      assert.notInclude(JSON.stringify(activity.params), newSecret)

      webhook.setFailure = new TelegramWebhookError('network')
      const failed = await config.rotateSecret(actor)
      assert.deepEqual(failed, { ok: false, reason: 'network', description: undefined })
      assert.equal(await config.getWebhookSecret(), newSecret)
    } finally {
      restore()
    }
  })

  test('rotateSecret without any token is not_configured', async ({ assert, swap }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      assert.deepEqual(await config.rotateSecret(actor), { ok: false, reason: 'not_configured' })
    } finally {
      restore()
    }
  })

  test('reregisterWebhook: re-registers with the resolved token and stored secret', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      const stored = await config.getWebhookSecret()

      const result = await config.reregisterWebhook(actor)
      assert.deepEqual(result, { ok: true, mode: 'webhook', generatedSecret: false })
      assert.lengthOf(webhook.setCalls, 2)
      assert.equal(webhook.setCalls[1].token, DASH_TOKEN)
      assert.equal(webhook.setCalls[1].secretToken, stored)
      assert.equal(await config.getWebhookSecret(), stored)

      const activity = await ActivityLog.query()
        .where('action', 'telegram.webhook_registered')
        .orderBy('occurred_at', 'desc')
        .first()
      assert.deepEqual(activity?.params, { reason: 'reregister' })
      assert.notInclude(JSON.stringify(activity?.params ?? {}), stored ?? '')
    } finally {
      restore()
    }
  })

  test('reregisterWebhook env-only without a secret generates and saves one (boolean only in result)', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({
      ...WEBHOOK_ENV,
      botToken: ENV_TOKEN,
    }))
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      assert.isNull(await config.getWebhookSecret())
      const result = await config.reregisterWebhook(actor)
      assert.deepEqual(result, { ok: true, mode: 'webhook', generatedSecret: true })
      assert.lengthOf(webhook.setCalls, 1)
      assert.equal(webhook.setCalls[0].token, ENV_TOKEN)
      const generated = webhook.setCalls[0].secretToken
      assert.match(generated, SECRET_SHAPE)
      assert.equal(await config.getWebhookSecret(), generated)
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.notInclude(JSON.stringify(result), generated)
    } finally {
      restore()
    }
  })

  test('reregisterWebhook failure saves nothing', async ({ assert, swap }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({
      ...WEBHOOK_ENV,
      botToken: ENV_TOKEN,
    }))
    const webhook = new FakeWebhookClient()
    webhook.setFailure = new TelegramWebhookError('rejected', { description: 'bad url' })
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      const result = await config.reregisterWebhook(actor)
      assert.deepEqual(result, { ok: false, reason: 'rejected', description: 'bad url' })
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
      assert.isNull(await config.getWebhookSecret())
    } finally {
      restore()
    }
  })

  test('disconnect (webhook): deletes the webhook, removes the row, falls back to env', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => ({
      ...WEBHOOK_ENV,
      botToken: ENV_TOKEN,
      webhookSecret: ENV_SECRET,
    }))
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      const result = await config.disconnect(actor)
      assert.deepEqual(result, { ok: true, webhookDeleted: true, warning: null })
      assert.deepEqual(webhook.deleteCalls, [DASH_TOKEN])
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
      assert.equal(await config.getBotToken(), ENV_TOKEN)
      assert.equal(await config.getWebhookSecret(), ENV_SECRET)

      const activity = await ActivityLog.findByOrFail('action', 'telegram.disconnected')
      assert.deepEqual(activity.params, { webhookDeleted: true })
    } finally {
      restore()
    }
  })

  test('disconnect: network failure on deleteWebhook still disconnects and reports a warning', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      webhook.deleteFailure = new TelegramWebhookError('network')
      const result = await config.disconnect(actor)
      assert.deepEqual(result, { ok: true, webhookDeleted: false, warning: 'network' })
      assert.isNull(await InstanceSetting.findBy('key', 'telegram'))
      assert.isNull(await config.getBotToken())

      const activity = await ActivityLog.findByOrFail('action', 'telegram.disconnected')
      assert.deepEqual(activity.params, { webhookDeleted: false })
    } finally {
      restore()
    }
  })

  test('getPublicStatus exposes live webhook info (match) without secrets', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    webhook.info = {
      url: 'https://example.test/telegram/webhook',
      pendingUpdateCount: 7,
      lastErrorMessage: 'Failed to deliver update',
      lastErrorAt: new Date('2026-01-02T03:04:05.000Z'),
    }
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      const secret = await config.getWebhookSecret()
      const status = await config.getPublicStatus()
      assert.deepEqual(status.webhook, {
        registeredUrl: 'https://example.test/telegram/webhook',
        matchesAppUrl: true,
        pendingUpdateCount: 7,
        lastErrorMessage: 'Failed to deliver update',
        lastErrorAt: '2026-01-02T03:04:05.000Z',
      })
      assert.isNull(status.webhookError)
      assert.notInclude(JSON.stringify(status), DASH_TOKEN)
      assert.notInclude(JSON.stringify(status), secret ?? '')
    } finally {
      restore()
    }
  })

  test('getPublicStatus reports a webhook URL mismatch', async ({ assert, swap }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    webhook.info = {
      url: 'https://other.example.test/telegram/webhook',
      pendingUpdateCount: 0,
      lastErrorMessage: null,
      lastErrorAt: null,
    }
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      await config.connect(actor, DASH_TOKEN)
      const status = await config.getPublicStatus()
      assert.equal(status.webhook?.registeredUrl, 'https://other.example.test/telegram/webhook')
      assert.isFalse(status.webhook?.matchesAppUrl)
      assert.isNull(status.webhookError)
    } finally {
      restore()
    }
  })

  test('getPublicStatus webhookError when getWebhookInfo fails; null when not configured', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => WEBHOOK_ENV)
    const webhook = new FakeWebhookClient()
    swap(TelegramBotProbe, new FakeProbe())
    swap(TelegramWebhookClient, webhook)
    try {
      const unconfigured = await config.getPublicStatus()
      assert.isNull(unconfigured.webhook)
      assert.isNull(unconfigured.webhookError)
      assert.lengthOf(webhook.infoCalls, 0)

      await config.connect(actor, DASH_TOKEN)
      webhook.infoFailure = new TelegramWebhookError('network')
      const failed = await config.getPublicStatus()
      assert.isNull(failed.webhook)
      assert.equal(failed.webhookError, 'network')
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
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      await config.connect(actor, DASH_TOKEN)

      const result = await config.testConnection(actor)
      assert.deepEqual(result, { ok: true, username: 'dash_bot' })
      assert.deepEqual(probe.calls, [DASH_TOKEN, DASH_TOKEN])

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
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      await config.connect(actor, DASH_TOKEN)
      probe.failure = new TelegramProbeError('invalid_token')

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
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      const result = await config.testConnection(actor)
      assert.deepEqual(result, { ok: false, reason: 'not_configured' })
      assert.deepEqual(probe.calls, [])
    } finally {
      restore()
    }
  })

  test('connect replaces the token and refreshes the cached username/status', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      await config.connect(actor, 'token-one')
      await config.testConnection(actor)
      const before = await config.getPublicStatus()
      assert.equal(before.botUsername, 'dash_bot')
      assert.equal(before.connectionStatus, 'ok')

      probe.username = 'second_bot'
      await config.connect(actor, 'token-two')
      const after = await config.getPublicStatus()
      assert.equal(after.botUsername, 'second_bot')
      assert.equal(after.connectionStatus, 'ok')
      assert.equal(await config.getBotToken(), 'token-two')
    } finally {
      restore()
    }
  })

  test('an override test against an existing saved row does not overwrite cached username/status', async ({
    assert,
    swap,
  }) => {
    const config = await app.container.make(TelegramConfigService)
    const actor = await makeAdmin()
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    probe.username = 'saved_bot'
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      await config.connect(actor, 'saved-token')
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
    const restore = config.setEnvReaderForTesting(() => POLLING_ENV)
    const probe = new FakeProbe()
    swap(TelegramBotProbe, probe)
    swap(TelegramWebhookClient, new FakeWebhookClient())
    try {
      const result = await config.testConnection(actor, 'unsaved-typed-token')
      assert.deepEqual(result, { ok: true, username: 'dash_bot' })
      assert.deepEqual(probe.calls, ['unsaved-typed-token'])
      assert.isNull(await config.getBotToken())
      const status = await config.getPublicStatus()
      assert.isNull(status.botUsername)
    } finally {
      restore()
    }
  })
})
