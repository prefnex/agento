import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import { ConnectorRegistry } from '#contracts/connector'
import type { ConnectorOAuthCredentials } from '#contracts/connector_oauth_transport'
import ActivityService from '#services/activity/activity_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import type { Actor } from '#services/actor'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Instance-level connector configuration (K062-Q1 answer A, INT-42
 * core half): per-connector OAuth client id/secret encrypted in
 * `instance_settings` under `connector_oauth:<id>` (K060 Telegram
 * pattern — jsonb holds no secrets, the encrypted blob holds
 * `{clientId, clientSecret}`), edited from the admin connectors
 * page. Environment variables, when set, OVERRIDE the dashboard
 * values (Q1 decision). The same service owns the two flat instance
 * seams: `connectors_enabled` (`{connectors: {<id>: boolean}}`,
 * absent = enabled) and `connections_max_active` (`{maxActive}`,
 * absent/null = unlimited, the INT-05 cap the ResourceLimits
 * default implementation reads).
 */
export const CONNECTORS_ENABLED_SETTING_KEY = 'connectors_enabled'
export const CONNECTIONS_MAX_ACTIVE_SETTING_KEY = 'connections_max_active'
const SECRET_PURPOSE = 'instance_settings.connector_oauth.secret'

function credentialsKey(connectorId: string): string {
  return `connector_oauth:${connectorId}`
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Reads one env var whether its schema is `string` or `secret`. */
function readEnvValue(key: string): string | null {
  const raw: unknown = env.get(key as never)
  if (typeof raw === 'string') {
    return nonEmpty(raw)
  }
  const released = (raw as { release?: () => string } | null)?.release?.()
  return nonEmpty(released)
}

export type ConnectorCredentialSource = 'dashboard' | 'env'

export interface PublicConnectorCredentials {
  configured: boolean
  source: ConnectorCredentialSource | null
  hasClientId: boolean
  hasClientSecret: boolean
}

export interface SaveConnectorCredentialsInput {
  clientId?: string
  clientSecret?: string
  clear?: boolean
}

@inject()
export default class ConnectorCredentialsService {
  constructor(
    private instanceSettings: InstanceSettingStoreService,
    private activity: ActivityService,
    private registry: ConnectorRegistry
  ) {}

  /**
   * Resolved credentials for one connector: env (when set) →
   * dashboard (encrypted) → null. Null simply means "not configured
   * on this instance" — the tile refuses to connect; boot is never
   * affected (lazy driver registration, K062-Q1).
   */
  async resolveCredentials(connectorId: string): Promise<ConnectorOAuthCredentials | null> {
    const definition = this.registry.get(connectorId)
    if (!definition) {
      return null
    }
    const envId = firstEnvValue(definition.envClientIdKeys)
    const envSecret = firstEnvValue(definition.envClientSecretKeys)
    if (envId && envSecret) {
      return { clientId: envId, clientSecret: envSecret }
    }
    const dashboard = await this.readDashboard(connectorId)
    if (dashboard.clientId && dashboard.clientSecret) {
      return { clientId: dashboard.clientId, clientSecret: dashboard.clientSecret }
    }
    return null
  }

  async hasCredentials(connectorId: string): Promise<boolean> {
    return (await this.resolveCredentials(connectorId)) !== null
  }

  /** Secret-free admin view (presence + source only, never values). */
  async getPublicStatus(connectorId: string): Promise<PublicConnectorCredentials> {
    const definition = this.registry.get(connectorId)
    const envId = definition ? firstEnvValue(definition.envClientIdKeys) : null
    const envSecret = definition ? firstEnvValue(definition.envClientSecretKeys) : null
    if (envId && envSecret) {
      return { configured: true, source: 'env', hasClientId: true, hasClientSecret: true }
    }
    const dashboard = await this.readDashboard(connectorId)
    return {
      configured: Boolean(dashboard.clientId && dashboard.clientSecret),
      source: dashboard.clientId || dashboard.clientSecret ? 'dashboard' : null,
      hasClientId: Boolean(dashboard.clientId),
      hasClientSecret: Boolean(dashboard.clientSecret),
    }
  }

  /**
   * Saves dashboard credentials (blank fields = unchanged, K041
   * rotate semantics; `clear` deletes the row so env applies).
   * Activity carries presence booleans only (SCR-05).
   */
  async saveFromAdmin(
    actor: Actor,
    connectorId: string,
    input: SaveConnectorCredentialsInput
  ): Promise<void> {
    if (input.clear) {
      await db.transaction(async (trx) => {
        await this.instanceSettings.remove(credentialsKey(connectorId), trx)
        await this.recordSaved(actor, connectorId, true, trx)
      })
      return
    }
    const newId = nonEmpty(input.clientId)
    const newSecret = nonEmpty(input.clientSecret)
    await db.transaction(async (trx) => {
      const existing = await this.instanceSettings.read(credentialsKey(connectorId), trx)
      const existingSecrets = existing ? this.decryptSecrets(existing.secretValueEncrypted) : {}
      const clientId = newId ?? existingSecrets.clientId ?? null
      const clientSecret = newSecret ?? existingSecrets.clientSecret ?? null
      if (!existing && !clientId && !clientSecret) {
        return
      }
      await this.instanceSettings.upsert(
        credentialsKey(connectorId),
        {},
        this.encryptSecrets({ clientId, clientSecret }),
        trx
      )
      await this.recordSaved(
        actor,
        connectorId,
        false,
        trx,
        Boolean(clientId),
        Boolean(clientSecret)
      )
    })
  }

  private async recordSaved(
    actor: Actor,
    connectorId: string,
    cleared: boolean,
    trx: TransactionClientContract,
    hasClientId?: boolean,
    hasClientSecret?: boolean
  ): Promise<void> {
    await this.activity.append(
      actor,
      {
        action: 'connector.credentials_saved',
        service: 'connectors',
        decisionSource: 'instance_admin',
        result: 'success',
        params: {
          connector: connectorId,
          cleared,
          ...(hasClientId !== undefined
            ? { hasClientId, hasClientSecret: hasClientSecret ?? false }
            : {}),
        },
      },
      trx
    )
  }

  /** INT-42 core enablement: absent flag = enabled; explicit false = hidden/refused. */
  async isEnabled(connectorId: string): Promise<boolean> {
    const row = await this.instanceSettings.read(CONNECTORS_ENABLED_SETTING_KEY)
    const map = row?.value.connectors
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      return true
    }
    return (map as Record<string, unknown>)[connectorId] !== false
  }

  async setEnabled(actor: Actor, connectorId: string, enabled: boolean): Promise<void> {
    await db.transaction(async (trx) => {
      const row = await this.instanceSettings.read(CONNECTORS_ENABLED_SETTING_KEY, trx)
      const existing =
        row?.value.connectors &&
        typeof row.value.connectors === 'object' &&
        !Array.isArray(row.value.connectors)
          ? { ...(row.value.connectors as Record<string, unknown>) }
          : {}
      existing[connectorId] = enabled
      await this.instanceSettings.upsert(
        CONNECTORS_ENABLED_SETTING_KEY,
        { connectors: existing },
        null,
        trx
      )
      await this.activity.append(
        actor,
        {
          action: enabled ? 'connector.enabled' : 'connector.disabled',
          service: 'connectors',
          decisionSource: 'instance_admin',
          result: 'success',
          params: { connector: connectorId },
        },
        trx
      )
    })
  }

  /** The INT-05 cap seam: absent/null/malformed = unlimited. */
  async getMaxActive(): Promise<number | null> {
    const row = await this.instanceSettings.read(CONNECTIONS_MAX_ACTIVE_SETTING_KEY)
    const value = row?.value.maxActive
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : null
  }

  async setMaxActive(actor: Actor, maxActive: number | null): Promise<void> {
    await db.transaction(async (trx) => {
      await this.instanceSettings.upsert(
        CONNECTIONS_MAX_ACTIVE_SETTING_KEY,
        { maxActive },
        null,
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'connector.max_active_changed',
          service: 'connectors',
          decisionSource: 'instance_admin',
          result: 'success',
          params: { maxActive: maxActive ?? 0 },
        },
        trx
      )
    })
  }

  private async readDashboard(
    connectorId: string
  ): Promise<{ clientId: string | null; clientSecret: string | null }> {
    const row = await this.instanceSettings.read(credentialsKey(connectorId))
    if (!row) {
      return { clientId: null, clientSecret: null }
    }
    const secrets = this.decryptSecrets(row.secretValueEncrypted)
    return { clientId: secrets.clientId ?? null, clientSecret: secrets.clientSecret ?? null }
  }

  private decryptSecrets(encrypted: Buffer | null): { clientId?: string; clientSecret?: string } {
    if (!encrypted) {
      return {}
    }
    const decrypted = encryption.decrypt<string>(encrypted.toString('utf8'), SECRET_PURPOSE)
    if (!decrypted) {
      throw new Error('Failed to decrypt stored connector credentials')
    }
    const parsed = JSON.parse(decrypted) as { clientId?: unknown; clientSecret?: unknown }
    return {
      ...(typeof parsed.clientId === 'string' && parsed.clientId
        ? { clientId: parsed.clientId }
        : {}),
      ...(typeof parsed.clientSecret === 'string' && parsed.clientSecret
        ? { clientSecret: parsed.clientSecret }
        : {}),
    }
  }

  private encryptSecrets(secrets: {
    clientId: string | null
    clientSecret: string | null
  }): Buffer {
    const payload: { clientId?: string; clientSecret?: string } = {}
    if (secrets.clientId) {
      payload.clientId = secrets.clientId
    }
    if (secrets.clientSecret) {
      payload.clientSecret = secrets.clientSecret
    }
    return Buffer.from(
      encryption.encrypt(JSON.stringify(payload), undefined, SECRET_PURPOSE),
      'utf8'
    )
  }
}

function firstEnvValue(keys: readonly string[] | undefined): string | null {
  if (!keys) {
    return null
  }
  for (const key of keys) {
    const value = readEnvValue(key)
    if (value) {
      return value
    }
  }
  return null
}
