import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import {
  MAIL_TRANSPORTS,
  mailSettingsValidator,
  type MailTransportKind,
} from '#validators/settings/mail_settings_validator'

const MAIL_SETTING_KEY = 'mail'
const SECRET_PURPOSE = 'instance_settings.mail.secret'
const CACHE_TTL_MS = 15_000

export interface MailSettingsValue {
  transport: MailTransportKind
  fromName: string
  fromAddress: string
  host?: string
  port?: number
  secure?: boolean
  user?: string
  baseUrl?: string
}

export type PublicMailSettings =
  | ({
      configured: true
      source: 'env' | 'database'
      hasSecret: boolean
    } & MailSettingsValue)
  | {
      configured: false
    }

/**
 * Internal resolved mail configuration used strictly by `MailService` at send
 * time. Never returned by public read methods, serialized, or logged (EML-10).
 */
export interface ResolvedMailSettings extends MailSettingsValue {
  source: 'env' | 'database'
  secret: string | null
}

export interface MailEnvOverrides {
  transport?: string
  fromName?: string
  fromAddress?: string
  host?: string
  port?: number
  secure?: boolean
  user?: string
  baseUrl?: string
  secret?: string
}

function readProcessMailEnv(): MailEnvOverrides {
  return {
    transport: env.get('MAIL_TRANSPORT'),
    fromName: env.get('MAIL_FROM_NAME'),
    fromAddress: env.get('MAIL_FROM_ADDRESS'),
    host: env.get('MAIL_HOST'),
    port: env.get('MAIL_PORT'),
    secure: env.get('MAIL_SECURE'),
    user: env.get('MAIL_USER'),
    baseUrl: env.get('MAIL_BASE_URL'),
    secret: env.get('MAIL_SECRET')?.release(),
  }
}

function isTransport(value: unknown): value is MailTransportKind {
  return typeof value === 'string' && (MAIL_TRANSPORTS as readonly string[]).includes(value)
}

@inject()
export default class MailSettingsService {
  private cachedDb: { expiresAt: number; settings: ResolvedMailSettings | null } | null = null
  private envReader: () => MailEnvOverrides = readProcessMailEnv

  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  /**
   * Allows unit tests to supply isolated `MAIL_*` environment overrides without
   * mutating global `process.env`.
   */
  setEnvReaderForTesting(reader: () => MailEnvOverrides): () => void {
    const previous = this.envReader
    this.envReader = reader
    return () => {
      this.envReader = previous
    }
  }

  clearCache(): void {
    this.cachedDb = null
  }

  /**
   * Public read used by admin controllers: the same secret-free shape as
   * `getSettings()` (EML-10, WEB-52). Kept as the named entry point for
   * read-only callers so the write-only secret rule stays obvious.
   */
  async readPublic(): Promise<PublicMailSettings> {
    return this.getSettings()
  }

  /**
   * Public read operation for admin/status callers: never exposes the password
   * or API key (EML-10).
   */

  async getSettings(): Promise<PublicMailSettings> {
    const resolved = await this.resolveForSend()
    if (!resolved) {
      return { configured: false }
    }

    const { secret, ...safe } = resolved
    return {
      configured: true,
      ...safe,
      hasSecret: Boolean(secret),
    }
  }

  /**
   * Saves mail settings in `instance_settings`, encrypting the password or API
   * key with `APP_KEY` and appending an `activity_logs` entry in the same
   * transaction (EML-10, EML-11, P018). Never returns or logs the secret.
   */
  async save(actor: Actor, input: unknown): Promise<PublicMailSettings> {
    const validated = await mailSettingsValidator.validate(input)

    const value: MailSettingsValue = {
      transport: validated.transport,
      fromName: validated.fromName,
      fromAddress: validated.fromAddress,
      ...(validated.host ? { host: validated.host } : {}),
      ...(validated.port !== undefined ? { port: validated.port } : {}),
      ...(validated.secure !== undefined ? { secure: validated.secure } : {}),
      ...(validated.user ? { user: validated.user } : {}),
      ...(validated.baseUrl ? { baseUrl: validated.baseUrl } : {}),
    }

    const newEncrypted =
      validated.secret !== undefined
        ? Buffer.from(encryption.encrypt(validated.secret, undefined, SECRET_PURPOSE), 'utf8')
        : undefined

    await db.transaction(async (trx) => {
      const existing = await this.instanceSettingRepository.findByKey(MAIL_SETTING_KEY, trx)
      const secretValueEncrypted =
        newEncrypted !== undefined ? newEncrypted : (existing?.secretValueEncrypted ?? null)

      await this.instanceSettingRepository.upsert(
        {
          key: MAIL_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.mail_updated',
          service: 'mail',
          decisionSource: 'user',
          result: 'success',
          params: { transport: validated.transport },
        },
        trx
      )

      trx.after('commit', () => {
        this.clearCache()
      })
    })

    this.clearCache()
    return this.getSettings()
  }

  /**
   * Internal resolution for `MailService` (EML-02, EML-09, EML-11).
   * Environment variables (`MAIL_*`), when set, override the database.
   */
  async resolveForSend(): Promise<ResolvedMailSettings | null> {
    const fromEnv = this.resolveFromEnv()
    if (fromEnv) {
      return fromEnv
    }

    const now = Date.now()
    if (this.cachedDb && this.cachedDb.expiresAt > now) {
      return this.cachedDb.settings
    }

    const row = await this.instanceSettingRepository.findByKey(MAIL_SETTING_KEY)
    if (!row || !row.value || typeof row.value !== 'object') {
      this.cachedDb = { expiresAt: now + CACHE_TTL_MS, settings: null }
      return null
    }

    const raw = row.value as Partial<MailSettingsValue>
    if (!isTransport(raw.transport) || !raw.fromAddress || !raw.fromName) {
      this.cachedDb = { expiresAt: now + CACHE_TTL_MS, settings: null }
      return null
    }

    let secret: string | null = null
    if (row.secretValueEncrypted) {
      const decrypted = encryption.decrypt<string>(
        row.secretValueEncrypted.toString('utf8'),
        SECRET_PURPOSE
      )
      if (!decrypted) {
        throw new Error('Failed to decrypt stored mail secret')
      }
      secret = decrypted
    }

    const settings: ResolvedMailSettings = {
      source: 'database',
      transport: raw.transport,
      fromName: raw.fromName,
      fromAddress: raw.fromAddress,
      ...(raw.host ? { host: raw.host } : {}),
      ...(raw.port !== undefined ? { port: raw.port } : {}),
      ...(raw.secure !== undefined ? { secure: raw.secure } : {}),
      ...(raw.user ? { user: raw.user } : {}),
      ...(raw.baseUrl ? { baseUrl: raw.baseUrl } : {}),
      secret,
    }

    this.cachedDb = { expiresAt: now + CACHE_TTL_MS, settings }
    return settings
  }

  private resolveFromEnv(): ResolvedMailSettings | null {
    const overrides = this.envReader()
    if (!isTransport(overrides.transport) || !overrides.fromAddress) {
      return null
    }

    if (overrides.transport === 'smtp' && !overrides.host) {
      return null
    }

    return {
      source: 'env',
      transport: overrides.transport,
      fromName: overrides.fromName?.trim() || 'Agento',
      fromAddress: overrides.fromAddress.trim(),
      ...(overrides.host ? { host: overrides.host.trim() } : {}),
      ...(overrides.port !== undefined ? { port: overrides.port } : {}),
      ...(overrides.secure !== undefined ? { secure: overrides.secure } : {}),
      ...(overrides.user ? { user: overrides.user.trim() } : {}),
      ...(overrides.baseUrl ? { baseUrl: overrides.baseUrl.trim() } : {}),
      secret: overrides.secret ?? null,
    }
  }
}
