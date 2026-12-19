import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import env from '#start/env'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

const TELEGRAM_SETTING_KEY = 'telegram'
const SECRET_PURPOSE = 'instance_settings.telegram.secret'
const CACHE_TTL_MS = 30_000
const WEBHOOK_PATH = '/telegram/webhook'

export type TelegramConfigSource = 'dashboard' | 'env'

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
}

export type TelegramConnectionTestResult =
  | { ok: true; username: string | null }
  | {
      ok: false
      reason: 'not_configured' | 'invalid_token' | 'network'
    }

export interface SaveTelegramSettingsInput {
  botToken?: string
  webhookSecret?: string
  clear?: boolean
}

export interface TelegramEnvOverrides {
  botToken?: string
  webhookSecret?: string
  botUsername?: string
  appUrl?: string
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
  }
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

  /** Public, secret-free status for the admin Channels page (WEB-52). */
  async getPublicStatus(): Promise<PublicTelegramSettings> {
    const dashboard = await this.readDashboard()
    const envValues = this.envReader()
    const envToken = nonEmpty(envValues.botToken)
    const envSecret = nonEmpty(envValues.webhookSecret)

    return {
      configured: Boolean(dashboard.botToken ?? envToken),
      hasBotToken: Boolean(dashboard.botToken ?? envToken),
      botTokenSource: dashboard.botToken ? 'dashboard' : envToken ? 'env' : null,
      hasWebhookSecret: Boolean(dashboard.webhookSecret ?? envSecret),
      webhookSecretSource: dashboard.webhookSecret ? 'dashboard' : envSecret ? 'env' : null,
      botUsername: dashboard.botUsername ?? nonEmpty(envValues.botUsername),
      connectionStatus: dashboard.connectionStatus,
      updatedAt: dashboard.updatedAt,
      webhookUrl: this.webhookUrl(),
    }
  }

  /** The public webhook URL to register with Telegram (`APP_URL` + route). */
  webhookUrl(): string {
    const appUrl = this.envReader().appUrl ?? env.get('APP_URL') ?? ''
    return `${appUrl.replace(/\/+$/, '')}${WEBHOOK_PATH}`
  }

  /**
   * Saves dashboard values (blank fields = unchanged, K041 rotate
   * semantics). `clear: true` deletes the settings row so resolution
   * falls back to env. Changing the token drops the cached bot
   * username/status. Activity entries carry presence booleans only —
   * never token material (P018, SCR-05).
   */
  async saveFromAdmin(actor: Actor, input: SaveTelegramSettingsInput): Promise<void> {
    if (input.clear) {
      await db.transaction(async (trx) => {
        await this.instanceSettings.remove(TELEGRAM_SETTING_KEY, trx)
        await this.activity.append(
          actor,
          {
            action: 'telegram.config_saved',
            service: 'telegram',
            decisionSource: 'user',
            result: 'success',
            params: { cleared: true },
          },
          trx
        )
      })
      this.clearCache()
      return
    }

    const newToken = nonEmpty(input.botToken)
    const newSecret = nonEmpty(input.webhookSecret)

    await db.transaction(async (trx) => {
      const existing = await this.instanceSettings.read(TELEGRAM_SETTING_KEY, trx)
      const existingSecrets = existing ? this.decryptSecrets(existing.secretValueEncrypted) : {}
      const botToken = newToken ?? existingSecrets.botToken ?? null
      const webhookSecret = newSecret ?? existingSecrets.webhookSecret ?? null

      if (!existing && !botToken && !webhookSecret) {
        // A blank submit against env-only config changes nothing.
        return
      }

      const tokenChanged = newToken !== null && newToken !== (existingSecrets.botToken ?? null)
      const value: Record<string, unknown> = {
        ...(tokenChanged
          ? {}
          : {
              ...(existing?.value.botUsername ? { botUsername: existing.value.botUsername } : {}),
              ...(existing?.value.connectionStatus
                ? { connectionStatus: existing.value.connectionStatus }
                : {}),
            }),
        updatedAt: DateTime.now().toISO(),
      }

      await this.instanceSettings.upsert(
        TELEGRAM_SETTING_KEY,
        value,
        this.encryptSecrets({ botToken, webhookSecret }),
        trx
      )

      await this.activity.append(
        actor,
        {
          action: 'telegram.config_saved',
          service: 'telegram',
          decisionSource: 'user',
          result: 'success',
          params: { hasBotToken: Boolean(botToken), hasWebhookSecret: Boolean(webhookSecret) },
        },
        trx
      )
    })

    this.clearCache()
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
