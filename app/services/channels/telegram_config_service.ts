import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import env from '#start/env'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'
import TelegramWebhookClient, {
  TelegramWebhookError,
  type TelegramWebhookFailureReason,
} from '#contracts/telegram_webhook_client'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

const TELEGRAM_SETTING_KEY = 'telegram'
const SECRET_PURPOSE = 'instance_settings.telegram.secret'
const CACHE_TTL_MS = 30_000
const WEBHOOK_PATH = '/telegram/webhook'

export type TelegramConfigSource = 'dashboard' | 'env'

export type TelegramMode = 'webhook' | 'polling'

export interface PublicTelegramWebhookStatus {
  registeredUrl: string | null
  matchesAppUrl: boolean
  pendingUpdateCount: number
  lastErrorMessage: string | null
  lastErrorAt: string | null
}

export interface PublicTelegramSettings {
  configured: boolean
  hasBotToken: boolean
  botTokenSource: TelegramConfigSource | null
  hasWebhookSecret: boolean
  webhookSecretSource: TelegramConfigSource | null
  botUsername: string | null
  connectionStatus: 'ok' | 'failed' | null
  updatedAt: string | null
  webhookUrl: string
  mode: TelegramMode
  webhook: PublicTelegramWebhookStatus | null
  webhookError: TelegramWebhookFailureReason | null
}

export type TelegramConnectResult =
  | { ok: true; username: string | null; mode: TelegramMode }
  | { ok: false; reason: 'invalid_token' | 'rejected' | 'network'; description?: string }

export type TelegramRotateSecretResult =
  | { ok: true; mode: TelegramMode }
  | {
      ok: false
      reason: 'not_configured' | 'invalid_token' | 'rejected' | 'network'
      description?: string
    }

export type TelegramReregisterResult =
  | { ok: true; mode: TelegramMode; generatedSecret: boolean }
  | {
      ok: false
      reason: 'not_configured' | 'invalid_token' | 'rejected' | 'network'
      description?: string
    }

export interface TelegramDisconnectResult {
  ok: true
  webhookDeleted: boolean
  warning: TelegramWebhookFailureReason | null
}

export type TelegramConnectionTestResult =
  | { ok: true; username: string | null }
  | {
      ok: false
      reason: 'not_configured' | 'invalid_token' | 'network'
    }

export interface TelegramEnvOverrides {
  botToken?: string
  webhookSecret?: string
  botUsername?: string
  appUrl?: string
  polling?: boolean
}

interface DashboardTelegramConfig {
  botToken: string | null
  webhookSecret: string | null
  botUsername: string | null
  connectionStatus: 'ok' | 'failed' | null
  updatedAt: string | null
}

function readProcessTelegramEnv(): TelegramEnvOverrides {
  return {
    botToken: env.get('TELEGRAM_BOT_TOKEN')?.release(),
    webhookSecret: env.get('TELEGRAM_WEBHOOK_SECRET')?.release(),
    botUsername: env.get('TELEGRAM_BOT_USERNAME'),
    appUrl: env.get('APP_URL'),
    polling: env.get('TELEGRAM_POLLING') === true ? true : undefined,
  }
}

function generateWebhookSecret(): string {
  return randomBytes(32).toString('base64url')
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function stringField(value: Record<string, unknown>, key: string): string | null {
  const field = value[key]
  return typeof field === 'string' && field ? field : null
}

/**
 * Telegram bot configuration from the dashboard (K060, P002): the
 * bot token and webhook secret live encrypted in `instance_settings`
 * under key `telegram` (K011 pattern — the jsonb value holds only
 * non-secret state: cached bot username, last connection-test
 * status, updatedAt; the encrypted blob holds `{botToken,
 * webhookSecret}`). Resolution order per value: dashboard → env →
 * null. Env values are never copied into the DB. The webhook guard,
 * the grammY provider/sender and the link flow all read through this
 * service, so a saved value takes effect without a restart.
 *
 * Registered as a container singleton (TelegramProvider) so the 30s
 * in-memory cache of the dashboard row is shared and invalidated on
 * save. The env fallback is read fresh on every resolution (cheap)
 * so env-only deployments behave exactly as before.
 */
@inject()
export default class TelegramConfigService {
  private cachedDashboard: { expiresAt: number; config: DashboardTelegramConfig } | null = null
  private envReader: () => TelegramEnvOverrides = readProcessTelegramEnv

  constructor(
    private instanceSettings: InstanceSettingStoreService,
    private activity: ActivityService
  ) {}

  /**
   * Allows unit tests to supply isolated env values without mutating
   * global `process.env` (MailSettingsService precedent).
   */
  setEnvReaderForTesting(reader: () => TelegramEnvOverrides): () => void {
    const previous = this.envReader
    this.envReader = reader
    return () => {
      this.envReader = previous
    }
  }

  clearCache(): void {
    this.cachedDashboard = null
  }

  async getBotToken(): Promise<string | null> {
    const dashboard = await this.readDashboard()
    return dashboard.botToken ?? nonEmpty(this.envReader().botToken)
  }

  async getWebhookSecret(): Promise<string | null> {
    const dashboard = await this.readDashboard()
    return dashboard.webhookSecret ?? nonEmpty(this.envReader().webhookSecret)
  }

  /**
   * Bot username for display/deep links: the username cached by the
   * last successful connection test wins, then the env value.
   */
  async getBotUsername(): Promise<string | null> {
    const dashboard = await this.readDashboard()
    return dashboard.botUsername ?? nonEmpty(this.envReader().botUsername)
  }

  isPollingMode(): boolean {
    const override = this.envReader().polling
    if (override !== undefined) {
      return override
    }
    return env.get('TELEGRAM_POLLING') === true
  }

  /** Public, secret-free status for the admin Channels page (WEB-52). */
  async getPublicStatus(): Promise<PublicTelegramSettings> {
    const dashboard = await this.readDashboard()
    const envValues = this.envReader()
    const envToken = nonEmpty(envValues.botToken)
    const envSecret = nonEmpty(envValues.webhookSecret)
    const mode: TelegramMode = this.isPollingMode() ? 'polling' : 'webhook'
    const webhookUrl = this.webhookUrl()
    const token = dashboard.botToken ?? envToken

    let webhook: PublicTelegramWebhookStatus | null = null
    let webhookError: TelegramWebhookFailureReason | null = null
    if (token && mode === 'webhook') {
      try {
        const client = await app.container.make(TelegramWebhookClient)
        const info = await client.getWebhookInfo(token)
        webhook = {
          registeredUrl: info.url,
          matchesAppUrl: info.url === webhookUrl,
          pendingUpdateCount: info.pendingUpdateCount,
          lastErrorMessage: info.lastErrorMessage,
          lastErrorAt: info.lastErrorAt ? info.lastErrorAt.toISOString() : null,
        }
      } catch (error) {
        webhook = null
        webhookError = error instanceof TelegramWebhookError ? error.reason : 'network'
      }
    }

    return {
      configured: Boolean(dashboard.botToken ?? envToken),
      hasBotToken: Boolean(dashboard.botToken ?? envToken),
      botTokenSource: dashboard.botToken ? 'dashboard' : envToken ? 'env' : null,
      hasWebhookSecret: Boolean(dashboard.webhookSecret ?? envSecret),
      webhookSecretSource: dashboard.webhookSecret ? 'dashboard' : envSecret ? 'env' : null,
      botUsername: dashboard.botUsername ?? nonEmpty(envValues.botUsername),
      connectionStatus: dashboard.connectionStatus,
      updatedAt: dashboard.updatedAt,
      webhookUrl,
      mode,
      webhook,
      webhookError,
    }
  }

  /** The public webhook URL to register with Telegram (`APP_URL` + route). */
  webhookUrl(): string {
    const appUrl = this.envReader().appUrl ?? env.get('APP_URL') ?? ''
    return `${appUrl.replace(/\/+$/, '')}${WEBHOOK_PATH}`
  }

  /**
   * One-click connect (K080): validates the token with `getMe`,
   * generates a hidden webhook secret server-side, registers the
   * webhook with Telegram, and only then persists the encrypted
   * pair. Any Telegram failure saves nothing. Network calls never
   * run inside a transaction. Activity carries the mode only —
   * never token or secret material (P018, SCR-05).
   */
  async connect(actor: Actor, botToken: string): Promise<TelegramConnectResult> {
    const token = botToken.trim()
    if (!token) {
      return { ok: false, reason: 'invalid_token' }
    }

    let username: string | null
    try {
      const probe = await app.container.make(TelegramBotProbe)
      const me = await probe.getMe(token)
      username = me.username
    } catch (error) {
      if (error instanceof TelegramProbeError) {
        return { ok: false, reason: error.reason }
      }
      return { ok: false, reason: 'network' }
    }

    const secret = generateWebhookSecret()
    const mode: TelegramMode = this.isPollingMode() ? 'polling' : 'webhook'

    if (mode === 'webhook') {
      try {
        const client = await app.container.make(TelegramWebhookClient)
        await client.setWebhook(token, { url: this.webhookUrl(), secretToken: secret })
      } catch (error) {
        if (error instanceof TelegramWebhookError) {
          return { ok: false, reason: error.reason, description: error.description }
        }
        return { ok: false, reason: 'network' }
      }
    }

    await db.transaction(async (trx) => {
      const value: Record<string, unknown> = {
        ...(username ? { botUsername: username } : {}),
        connectionStatus: 'ok',
        updatedAt: DateTime.now().toISO(),
      }
      await this.instanceSettings.upsert(
        TELEGRAM_SETTING_KEY,
        value,
        this.encryptSecrets({ botToken: token, webhookSecret: secret }),
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'telegram.connected',
          service: 'telegram',
          decisionSource: 'user',
          result: 'success',
          params: { mode },
        },
        trx
      )
    })

    this.clearCache()
    return { ok: true, username, mode }
  }

  /**
   * Rotates the webhook secret (K080): registers the new secret with
   * Telegram first; on failure the stored secret is left unchanged.
   */
  async rotateSecret(actor: Actor): Promise<TelegramRotateSecretResult> {
    const token = await this.getBotToken()
    if (!token) {
      return { ok: false, reason: 'not_configured' }
    }

    const newSecret = generateWebhookSecret()
    const mode: TelegramMode = this.isPollingMode() ? 'polling' : 'webhook'

    if (mode === 'webhook') {
      try {
        const client = await app.container.make(TelegramWebhookClient)
        await client.setWebhook(token, { url: this.webhookUrl(), secretToken: newSecret })
      } catch (error) {
        if (error instanceof TelegramWebhookError) {
          return { ok: false, reason: error.reason, description: error.description }
        }
        return { ok: false, reason: 'network' }
      }
    }

    await db.transaction(async (trx) => {
      const existing = await this.instanceSettings.read(TELEGRAM_SETTING_KEY, trx)
      const existingSecrets = existing ? this.decryptSecrets(existing.secretValueEncrypted) : {}
      const dashboardToken = existingSecrets.botToken ?? null
      const value: Record<string, unknown> = {
        ...(existing?.value ?? {}),
        updatedAt: DateTime.now().toISO(),
      }
      await this.instanceSettings.upsert(
        TELEGRAM_SETTING_KEY,
        value,
        this.encryptSecrets({ botToken: dashboardToken, webhookSecret: newSecret }),
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'telegram.webhook_registered',
          service: 'telegram',
          decisionSource: 'user',
          result: 'success',
          params: { reason: 'rotate' },
        },
        trx
      )
    })

    this.clearCache()
    return { ok: true, mode }
  }

  /**
   * Re-registers the webhook with the resolved token and secret
   * (K080). An env-only config without any secret gets one generated
   * and persisted; the result reports only whether that happened —
   * never the secret itself.
   */
  async reregisterWebhook(actor: Actor): Promise<TelegramReregisterResult> {
    const token = await this.getBotToken()
    if (!token) {
      return { ok: false, reason: 'not_configured' }
    }

    let secret = await this.getWebhookSecret()
    let generatedSecret = false
    if (!secret) {
      secret = generateWebhookSecret()
      generatedSecret = true
    }

    const mode: TelegramMode = this.isPollingMode() ? 'polling' : 'webhook'

    if (mode === 'webhook') {
      try {
        const client = await app.container.make(TelegramWebhookClient)
        await client.setWebhook(token, { url: this.webhookUrl(), secretToken: secret })
      } catch (error) {
        if (error instanceof TelegramWebhookError) {
          return { ok: false, reason: error.reason, description: error.description }
        }
        return { ok: false, reason: 'network' }
      }
    }

    await db.transaction(async (trx) => {
      if (generatedSecret) {
        const existing = await this.instanceSettings.read(TELEGRAM_SETTING_KEY, trx)
        const existingSecrets = existing ? this.decryptSecrets(existing.secretValueEncrypted) : {}
        const dashboardToken = existingSecrets.botToken ?? null
        const value: Record<string, unknown> = {
          ...(existing?.value ?? {}),
          updatedAt: DateTime.now().toISO(),
        }
        await this.instanceSettings.upsert(
          TELEGRAM_SETTING_KEY,
          value,
          this.encryptSecrets({ botToken: dashboardToken, webhookSecret: secret }),
          trx
        )
      }
      await this.activity.append(
        actor,
        {
          action: 'telegram.webhook_registered',
          service: 'telegram',
          decisionSource: 'user',
          result: 'success',
          params: { reason: 'reregister' },
        },
        trx
      )
    })

    this.clearCache()
    return { ok: true, mode, generatedSecret }
  }

  /**
   * Disconnects the dashboard config (K080): best-effort webhook
   * deletion for a dashboard token, then removal of the settings row
   * so resolution falls back to env. A failed deletion never blocks
   * the removal — it is reported as a warning instead.
   */
  async disconnect(actor: Actor): Promise<TelegramDisconnectResult> {
    const dashboard = await this.readDashboard()
    let webhookDeleted = false
    let warning: TelegramWebhookFailureReason | null = null

    if (dashboard.botToken && !this.isPollingMode()) {
      try {
        const client = await app.container.make(TelegramWebhookClient)
        await client.deleteWebhook(dashboard.botToken)
        webhookDeleted = true
      } catch (error) {
        webhookDeleted = false
        warning = error instanceof TelegramWebhookError ? error.reason : 'network'
      }
    }

    await db.transaction(async (trx) => {
      await this.instanceSettings.remove(TELEGRAM_SETTING_KEY, trx)
      await this.activity.append(
        actor,
        {
          action: 'telegram.disconnected',
          service: 'telegram',
          decisionSource: 'user',
          result: 'success',
          params: { webhookDeleted },
        },
        trx
      )
    })

    this.clearCache()
    return { ok: true, webhookDeleted, warning }
  }

  /**
   * Live `getMe` probe through the TelegramBotProbe contract. Uses
   * the resolved token (dashboard → env) unless an in-memory
   * `tokenOverride` is supplied for test-before-save (never persisted
   * or logged). The outcome is cached into the settings row for
   * display — except for overrides, whose username must not be
   * attributed to the saved config. Activity carries `result` only.
   */
  async testConnection(
    actor: Actor,
    tokenOverride?: string | null
  ): Promise<TelegramConnectionTestResult> {
    const override = nonEmpty(tokenOverride)
    const token = override ?? (await this.getBotToken())

    if (!token) {
      await this.recordTestResult(actor, 'fail')
      return { ok: false, reason: 'not_configured' }
    }

    let result: TelegramConnectionTestResult
    try {
      const probe = await app.container.make(TelegramBotProbe)
      const { username } = await probe.getMe(token)
      result = { ok: true, username }
    } catch (error) {
      result =
        error instanceof TelegramProbeError
          ? { ok: false, reason: error.reason }
          : { ok: false, reason: 'network' }
    }

    if (!override) {
      await this.persistTestOutcome(result)
    }
    await this.recordTestResult(actor, result.ok ? 'ok' : 'fail')
    return result
  }

  private async persistTestOutcome(result: TelegramConnectionTestResult): Promise<void> {
    await db.transaction(async (trx) => {
      const existing = await this.instanceSettings.read(TELEGRAM_SETTING_KEY, trx)
      const value: Record<string, unknown> = {
        ...(existing?.value ?? {}),
        connectionStatus: result.ok ? 'ok' : 'failed',
        updatedAt: DateTime.now().toISO(),
      }
      if (result.ok && result.username) {
        value.botUsername = result.username
      } else if (result.ok) {
        delete value.botUsername
      }
      await this.instanceSettings.upsert(
        TELEGRAM_SETTING_KEY,
        value,
        existing?.secretValueEncrypted ?? this.encryptSecrets({}),
        trx
      )
    })
    this.clearCache()
  }

  private async recordTestResult(actor: Actor, outcome: 'ok' | 'fail'): Promise<void> {
    await db.transaction(async (trx) => {
      await this.activity.append(
        actor,
        {
          action: 'telegram.connection_tested',
          service: 'telegram',
          decisionSource: 'user',
          result: outcome === 'ok' ? 'success' : 'failed',
          params: { result: outcome },
        },
        trx
      )
    })
  }

  private async readDashboard(): Promise<DashboardTelegramConfig> {
    const now = Date.now()
    if (this.cachedDashboard && this.cachedDashboard.expiresAt > now) {
      return this.cachedDashboard.config
    }

    const row = await this.instanceSettings.read(TELEGRAM_SETTING_KEY)
    let config: DashboardTelegramConfig
    if (!row) {
      config = {
        botToken: null,
        webhookSecret: null,
        botUsername: null,
        connectionStatus: null,
        updatedAt: null,
      }
    } else {
      const secrets = this.decryptSecrets(row.secretValueEncrypted)
      config = {
        botToken: secrets.botToken ?? null,
        webhookSecret: secrets.webhookSecret ?? null,
        botUsername: stringField(row.value, 'botUsername'),
        connectionStatus:
          row.value.connectionStatus === 'ok' || row.value.connectionStatus === 'failed'
            ? row.value.connectionStatus
            : null,
        updatedAt: stringField(row.value, 'updatedAt') ?? row.updatedAt.toISO(),
      }
    }

    this.cachedDashboard = { expiresAt: now + CACHE_TTL_MS, config }
    return config
  }

  private decryptSecrets(encrypted: Buffer | null): { botToken?: string; webhookSecret?: string } {
    if (!encrypted) {
      return {}
    }
    const decrypted = encryption.decrypt<string>(encrypted.toString('utf8'), SECRET_PURPOSE)
    if (!decrypted) {
      throw new Error('Failed to decrypt stored telegram secret')
    }
    const parsed = JSON.parse(decrypted) as { botToken?: unknown; webhookSecret?: unknown }
    return {
      ...(typeof parsed.botToken === 'string' && parsed.botToken
        ? { botToken: parsed.botToken }
        : {}),
      ...(typeof parsed.webhookSecret === 'string' && parsed.webhookSecret
        ? { webhookSecret: parsed.webhookSecret }
        : {}),
    }
  }

  private encryptSecrets(secrets: {
    botToken?: string | null
    webhookSecret?: string | null
  }): Buffer {
    const payload: { botToken?: string; webhookSecret?: string } = {}
    if (secrets.botToken) {
      payload.botToken = secrets.botToken
    }
    if (secrets.webhookSecret) {
      payload.webhookSecret = secrets.webhookSecret
    }
    return Buffer.from(
      encryption.encrypt(JSON.stringify(payload), undefined, SECRET_PURPOSE),
      'utf8'
    )
  }
}
