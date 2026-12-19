import { statfs } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import KeyProvider from '#contracts/key_provider'
import { QUEUE_NAMES } from '#config/queue'
import ModelCatalogService from '#services/ai/model_catalog_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import StorageBackendsService from '#services/vault/storage_backends_service'

export type SystemCheckStatus = 'ok' | 'missing' | 'misconfigured' | 'unknown'

export type SystemCheckResult = {
  key: string
  labelKey: string
  status: SystemCheckStatus
  detailKey?: string
  detailParams?: Record<string, string | number>
  actionRoute?: string
}

export type SystemCheckOutcome = Omit<SystemCheckResult, 'key' | 'labelKey'>

export interface SystemCheckDefinition {
  key: string
  labelKey: string
  run: () => Promise<SystemCheckOutcome>
}

export interface QueueProbeResult {
  /** Jobs ready to run (waiting + prioritized) across all queues. */
  waiting: number
  /** Epoch ms of the oldest ready job's creation, or null when none wait. */
  oldestWaitingAt: number | null
}

/** Created-vs-available extension state (K059-Q1: `pg_extension` vs catalog). */
export interface ExtensionState {
  created: string[]
  available: string[]
}

/**
 * The live probes the registered checks read through. The defaults hit
 * the real infrastructure (PostgreSQL extension catalog, Redis ping,
 * BullMQ queues, the key/catalog/config services, `statfs` on the app
 * folder); unit tests substitute stubs so each check's verdict mapping
 * is asserted without infrastructure.
 */
export interface SystemHealthDeps {
  extensionState(): Promise<ExtensionState>
  pingRedis(): Promise<void>
  probeQueues(): Promise<QueueProbeResult>
  masterKeyConfigured(): Promise<boolean>
  countChatReadyProviders(): Promise<number>
  countEmbeddingReadyProviders(): Promise<number>
  telegramConfigured(): Promise<boolean>
  mailConfigured(): Promise<boolean>
  diskWarnPercent(): Promise<number>
  readDiskFreePercent(): Promise<number>
  /** Active `storage_backends` count (K049 SCL-13); optional for older test stubs. */
  countActiveStorageBackends?: () => Promise<number>
}

const CACHE_TTL_MS = 30_000
const REDIS_TIMEOUT_MS = 1_000
const QUEUE_TIMEOUT_MS = 2_500
/**
 * A ready job older than this with no consumption means no worker is
 * processing the queues (K059-R1): BullMQ's `getWorkers()` reads
 * CLIENT LIST filtered by SETNAME, which Agento workers never set, so
 * worker presence is judged from waiting-job staleness instead —
 * an observable signal only.
 */
const QUEUE_STALE_WAITING_MS = 5 * 60_000
/**
 * Disk warn threshold row shape (K059-R4): instance_settings row
 * `system_disk_warn_percent` whose jsonb value is exactly
 * `{ percent: number }`; anything else falls back to the default.
 * Written via instance-settings tooling (no admin UI in K059).
 */
const DISK_WARN_SETTING_KEY = 'system_disk_warn_percent'
const DEFAULT_DISK_WARN_PERCENT = 10

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const { promise: timeout, reject } = Promise.withResolvers<never>()
  setTimeout(() => reject(new Error('system check timed out')), ms).unref?.()
  return Promise.race([promise, timeout])
}

async function readNameColumn(
  client: ReturnType<typeof db.connection>,
  sql: string
): Promise<string[]> {
  const result = await client.rawQuery(sql)
  // Lucid's rawQuery result shape varies by driver (array vs { rows });
  // the auth_token repository reads it the same way (named cast).
  const rawRows: unknown = Array.isArray(result)
    ? result
    : ((result as { rows?: unknown }).rows ?? [])
  const rows = (Array.isArray(rawRows) ? rawRows : []) as Array<Record<string, unknown>>
  return rows.map((row) => row.name).filter((name): name is string => typeof name === 'string')
}

async function defaultExtensionState(): Promise<ExtensionState> {
  const client = db.connection()
  const [created, available] = await Promise.all([
    readNameColumn(client, 'SELECT extname AS name FROM pg_extension'),
    readNameColumn(client, 'SELECT name FROM pg_available_extensions'),
  ])
  return { created, available }
}

async function defaultPingRedis(): Promise<void> {
  await redis.connection().ioConnection.ping()
}

async function defaultProbeQueues(): Promise<QueueProbeResult> {
  const queue = await app.container.make('queue')
  const deadline = Date.now() + QUEUE_TIMEOUT_MS
  // K059-R2: per-queue probes run in parallel (allSettled, no
  // sequential loop). The deadline is re-checked between the counts
  // read and the oldest-job fetch inside each queue's probe, so
  // after the timeout no new commands are issued; commands already
  // in flight are single round-trips on the shared fail-fast Redis
  // connection, and the check's overall `withTimeout` race bounds
  // the wait regardless.
  const settled = await Promise.allSettled(
    QUEUE_NAMES.map(async (name) => {
      const bullQueue = queue.getQueue(name)
      const counts = await bullQueue.getJobCounts()
      const ready = (counts.waiting ?? 0) + (counts.prioritized ?? 0)
      if (ready === 0) {
        return { waiting: 0, oldestWaitingAt: null }
      }
      if (Date.now() > deadline) {
        throw new Error('queue probe past deadline')
      }
      const jobs = await bullQueue.getJobs(['waiting', 'prioritized'], 0, 99, true)
      const oldestWaitingAt = jobs.reduce<number | null>(
        (oldest, job) => (oldest === null || job.timestamp < oldest ? job.timestamp : oldest),
        null
      )
      return { waiting: ready, oldestWaitingAt }
    })
  )
  const failed = settled.find((result) => result.status === 'rejected')
  if (failed?.status === 'rejected') {
    throw failed.reason
  }
  const results = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  return {
    waiting: results.reduce((sum, result) => sum + result.waiting, 0),
    oldestWaitingAt: results.reduce<number | null>(
      (oldest, result) =>
        result.oldestWaitingAt !== null && (oldest === null || result.oldestWaitingAt < oldest)
          ? result.oldestWaitingAt
          : oldest,
      null
    ),
  }
}

async function defaultMasterKeyConfigured(): Promise<boolean> {
  try {
    const provider = await app.container.make(KeyProvider)
    return Boolean(provider.name)
  } catch {
    return false
  }
}

async function defaultCountChatReadyProviders(): Promise<number> {
  const catalog = await app.container.make(ModelCatalogService)
  const providers = await catalog.listCatalog()
  return providers.filter(
    (entry) =>
      entry.provider.enabled &&
      entry.provider.apiKeyEncrypted !== null &&
      entry.models.some(
        (model) =>
          model.enabled && model.missingSince === null && model.capabilities.includes('chat')
      )
  ).length
}

async function defaultCountEmbeddingReadyProviders(): Promise<number> {
  // K043-R3: same eligibility as embedding itself — the catalog
  // resolver (enabled + 1024 + embedding-capable provider) plus a
  // stored provider key, mirroring the chat-ready probe's key rule.
  const catalog = await app.container.make(ModelCatalogService)
  const candidate = await catalog.resolveEmbeddingCandidate()
  if (!candidate) {
    return 0
  }
  const providers = await catalog.listCatalog()
  const provider = providers.find((entry) => entry.provider.id === candidate.providerId)
  return provider?.provider.enabled && provider.provider.apiKeyEncrypted !== null ? 1 : 0
}

async function defaultTelegramConfigured(): Promise<boolean> {
  const telegram = await app.container.make(TelegramConfigService)
  const status = await telegram.getPublicStatus()
  return status.configured
}

async function defaultMailConfigured(): Promise<boolean> {
  const mail = await app.container.make(MailSettingsService)
  const settings = await mail.readPublic()
  return settings.configured
}

async function defaultDiskWarnPercent(): Promise<number> {
  const store = await app.container.make(InstanceSettingStoreService)
  const row = await store.read(DISK_WARN_SETTING_KEY)
  const percent = row?.value.percent
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    return DEFAULT_DISK_WARN_PERCENT
  }
  return Math.min(100, Math.max(0, percent))
}

async function defaultCountActiveStorageBackends(): Promise<number> {
  const service = await app.container.make(StorageBackendsService)
  return service.countActive()
}

async function defaultReadDiskFreePercent(): Promise<number> {
  const stats = await statfs(process.cwd())
  const total = stats.bsize * stats.blocks
  if (!total) {
    throw new Error('statfs reported no blocks')
  }
  // bavail: blocks available to unprivileged processes (usable free),
  // not bfree (which includes root-reserved blocks) — K059-Q2.
  return ((stats.bsize * stats.bavail) / total) * 100
}

function defaultDeps(): SystemHealthDeps {
  return {
    extensionState: defaultExtensionState,
    pingRedis: defaultPingRedis,
    probeQueues: defaultProbeQueues,
    masterKeyConfigured: defaultMasterKeyConfigured,
    countChatReadyProviders: defaultCountChatReadyProviders,
    countEmbeddingReadyProviders: defaultCountEmbeddingReadyProviders,
    telegramConfigured: defaultTelegramConfigured,
    mailConfigured: defaultMailConfigured,
    diskWarnPercent: defaultDiskWarnPercent,
    readDiskFreePercent: defaultReadDiskFreePercent,
    countActiveStorageBackends: defaultCountActiveStorageBackends,
  }
}

/**
 * Live prerequisite/config checks for the instance admin's System
 * status page (K059, P025 SCL-02/04/09/10): a small registry later
 * tasks extend via {@link register}, plus `runChecks()` executing
 * every check behind a per-check try/catch — a throwing check becomes
 * `unknown`, never a broken page. Results are cached 30s in memory on
 * the singleton instance (SystemHealthProvider) and shared by the
 * settings page and the dashboard toast prop. Checks report presence
 * booleans/counts only — never key material or connection strings
 * (P009). Read-only: nothing here mutates configuration (SCL-11).
 *
 * Status mapping: an absent prerequisite is `missing`, a present but
 * wrong value is `misconfigured` (master key unconfigured, disk below
 * the warn threshold, extension available but not created, ready jobs
 * stale unconsumed), and an indeterminate probe is `unknown`.
 * Extension verdicts read `pg_extension` (created in this DB) against
 * `pg_available_extensions` (K059-Q1); queue/worker health reads job
 * counts + oldest ready-job age, never a worker registry (K059-R1).
 *
 * Registry contract (P025 SCL-13): every critical dependency the
 * project relies on must have a check registered here — a task that
 * adds a hard dependency (extensions, Redis/queues/workers, master
 * key, linked AI providers, bot token, mail, storage backends, …)
 * without registering its check violates SCL-13. Future tasks add a
 * check in one call:
 * `register({ key, labelKey, run: async () => ({ status, detailKey, detailParams?, actionRoute? }) })`
 * with `labelKey`/`detailKey` under `settings.system.checks.<key>.*`
 * in both `ar`/`en` settings.json (K043 embedding-model and K049
 * storage-backend checks land this way).
 */
export default class SystemHealthService {
  private checks: SystemCheckDefinition[] = []
  private cache: { expiresAt: number; results: SystemCheckResult[] } | null = null
  private pending: Promise<SystemCheckResult[]> | null = null
  private extensionsInFlight: Promise<ExtensionState> | null = null
  private readonly deps: SystemHealthDeps

  constructor(deps: Partial<SystemHealthDeps> = {}) {
    this.deps = { ...defaultDeps(), ...deps }
    this.registerInitialChecks()
  }

  /** Register (or replace, by key) a check. Later tasks add theirs here. */
  register(check: SystemCheckDefinition): void {
    const index = this.checks.findIndex((entry) => entry.key === check.key)
    if (index >= 0) {
      this.checks[index] = check
    } else {
      this.checks.push(check)
    }
  }

  clearCache(): void {
    this.cache = null
  }

  async runChecks(): Promise<SystemCheckResult[]> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return this.cache.results
    }
    if (this.pending) {
      return this.pending
    }
    this.pending = this.executeChecks().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async executeChecks(): Promise<SystemCheckResult[]> {
    const results = await Promise.all(
      this.checks.map(async (check) => {
        try {
          const outcome = await check.run()
          return { key: check.key, labelKey: check.labelKey, ...outcome }
        } catch {
          return {
            key: check.key,
            labelKey: check.labelKey,
            status: 'unknown' as const,
            detailKey: 'settings.system.checks.unknownDetail',
          }
        }
      })
    )
    this.cache = { expiresAt: Date.now() + CACHE_TTL_MS, results }
    this.extensionsInFlight = null
    return results
  }

  /** Both extension checks share one extension-state read per run. */
  private extensionStateOnce(): Promise<ExtensionState> {
    this.extensionsInFlight ??= this.deps.extensionState()
    return this.extensionsInFlight
  }

  private registerInitialChecks(): void {
    const extensionCheck = (key: string, extension: string): SystemCheckDefinition => ({
      key,
      labelKey: `settings.system.checks.${key}.label`,
      run: async () => {
        const state = await this.extensionStateOnce()
        if (state.created.includes(extension)) {
          return { status: 'ok', detailKey: `settings.system.checks.${key}.ok` }
        }
        return state.available.includes(extension)
          ? { status: 'misconfigured', detailKey: `settings.system.checks.${key}.notCreated` }
          : { status: 'missing', detailKey: `settings.system.checks.${key}.missing` }
      },
    })

    this.register(extensionCheck('postgres_vector', 'vector'))
    this.register(extensionCheck('postgres_citext', 'citext'))

    this.register({
      key: 'redis',
      labelKey: 'settings.system.checks.redis.label',
      run: async () => {
        try {
          await withTimeout(this.deps.pingRedis(), REDIS_TIMEOUT_MS)
          return { status: 'ok', detailKey: 'settings.system.checks.redis.ok' }
        } catch {
          return { status: 'missing', detailKey: 'settings.system.checks.redis.unreachable' }
        }
      },
    })

    this.register({
      key: 'queues',
      labelKey: 'settings.system.checks.queues.label',
      run: async (): Promise<SystemCheckOutcome> => {
        let probe: QueueProbeResult
        try {
          probe = await withTimeout(this.deps.probeQueues(), QUEUE_TIMEOUT_MS)
        } catch {
          return { status: 'missing', detailKey: 'settings.system.checks.queues.unreachable' }
        }
        // K059-R1: no worker registry — a ready job sitting unconsumed
        // past QUEUE_STALE_WAITING_MS is the observable "no worker"
        // signal; fresh waiting jobs are fine (a worker may be busy).
        if (
          probe.oldestWaitingAt !== null &&
          Date.now() - probe.oldestWaitingAt > QUEUE_STALE_WAITING_MS
        ) {
          return {
            status: 'misconfigured',
            detailKey: 'settings.system.checks.queues.stale',
            detailParams: { waiting: probe.waiting },
          }
        }
        return {
          status: 'ok',
          detailKey: 'settings.system.checks.queues.ok',
          detailParams: { waiting: probe.waiting },
        }
      },
    })

    this.register({
      key: 'master_key',
      labelKey: 'settings.system.checks.masterKey.label',
      run: async () =>
        (await this.deps.masterKeyConfigured())
          ? { status: 'ok', detailKey: 'settings.system.checks.masterKey.ok' }
          : {
              status: 'misconfigured',
              detailKey: 'settings.system.checks.masterKey.unconfigured',
            },
    })

    this.register({
      key: 'ai_provider',
      labelKey: 'settings.system.checks.aiProvider.label',
      run: async () => {
        const ready = await this.deps.countChatReadyProviders()
        return ready > 0
          ? {
              status: 'ok',
              detailKey: 'settings.system.checks.aiProvider.ok',
              detailParams: { count: ready },
            }
          : {
              status: 'missing',
              detailKey: 'settings.system.checks.aiProvider.missing',
              actionRoute: 'admin.aiProviders.show',
            }
      },
    })

    this.register({
      key: 'embedding_model',
      labelKey: 'settings.system.checks.embedding_model.label',
      run: async () => {
        const ready = await this.deps.countEmbeddingReadyProviders()
        return ready > 0
          ? {
              status: 'ok',
              detailKey: 'settings.system.checks.embedding_model.ok',
              detailParams: { count: ready },
            }
          : {
              status: 'missing',
              detailKey: 'settings.system.checks.embedding_model.missing',
              actionRoute: 'admin.aiProviders.show',
            }
      },
    })

    this.register({
      key: 'telegram',
      labelKey: 'settings.system.checks.telegram.label',
      run: async () =>
        (await this.deps.telegramConfigured())
          ? { status: 'ok', detailKey: 'settings.system.checks.telegram.ok' }
          : {
              status: 'missing',
              detailKey: 'settings.system.checks.telegram.unconfigured',
              actionRoute: 'admin.channels.show',
            },
    })

    this.register({
      key: 'mail',
      labelKey: 'settings.system.checks.mail.label',
      run: async () =>
        (await this.deps.mailConfigured())
          ? { status: 'ok', detailKey: 'settings.system.checks.mail.ok' }
          : {
              status: 'missing',
              detailKey: 'settings.system.checks.mail.unconfigured',
              actionRoute: 'admin.instance.show',
            },
    })

    this.register({
      key: 'storage_backends',
      labelKey: 'settings.system.checks.storage_backends.label',
      run: async () =>
        (await (this.deps.countActiveStorageBackends ?? defaultCountActiveStorageBackends)()) > 0
          ? { status: 'ok', detailKey: 'settings.system.checks.storage_backends.ok' }
          : {
              status: 'missing',
              detailKey: 'settings.system.checks.storage_backends.missing',
              actionRoute: 'admin.storageBackends.show',
            },
    })

    this.register({
      key: 'disk',
      labelKey: 'settings.system.checks.disk.label',
      run: async () => {
        let freePercent: number
        let warnPercent: number
        try {
          freePercent = await this.deps.readDiskFreePercent()
          warnPercent = await this.deps.diskWarnPercent()
        } catch {
          return { status: 'unknown', detailKey: 'settings.system.checks.disk.unknown' }
        }
        const params = {
          freePercent: Math.round(freePercent),
          warnPercent: Math.round(warnPercent),
        }
        return freePercent < warnPercent
          ? {
              status: 'misconfigured',
              detailKey: 'settings.system.checks.disk.low',
              detailParams: params,
            }
          : { status: 'ok', detailKey: 'settings.system.checks.disk.ok', detailParams: params }
      },
    })
  }
}
