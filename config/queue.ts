import env from '#start/env'

/**
 * The seven BullMQ queues (QL-01), in priority order.
 */
export const QUEUE_NAMES = [
  'interactive',
  'outbound',
  'scheduled',
  'background',
  'cpu',
  'exec',
  'maintenance',
] as const

export type QueueName = (typeof QUEUE_NAMES)[number]

/**
 * Resolve the BullMQ key prefix (SO-40). Unset keeps the long-standing
 * `bull` prefix, so jobs already queued stay reachable during a rolling
 * deploy; switching to the `{agento}` cluster hash tag is a deliberate
 * cutover done with the queue drained (or every peer at once).
 */
export function resolveQueuePrefix(raw: string | undefined): string {
  return raw?.trim() ? raw.trim() : 'bull'
}

/**
 * Parse the WORKER_QUEUES environment variable into the list of queues a
 * worker process should serve. Unset or empty serves all queues.
 *
 * @throws Error when a name is not one of the known queues
 */
export function parseWorkerQueues(raw: string | undefined): QueueName[] {
  if (!raw?.trim()) {
    return [...QUEUE_NAMES]
  }

  const names = raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)

  const unknown = names.filter((name) => !(QUEUE_NAMES as readonly string[]).includes(name))
  if (unknown.length > 0) {
    throw new Error(
      `Unknown queue(s) in WORKER_QUEUES: ${unknown.join(', ')}. Valid queues: ${QUEUE_NAMES.join(', ')}`
    )
  }

  return names as QueueName[]
}

/*
|--------------------------------------------------------------------------
| Queue configuration
|--------------------------------------------------------------------------
|
| Redis connection and per-queue worker settings for BullMQ.
|
| The concurrency values below are provisional defaults until the load test
| (QL-03) and the admin setting (TSK-09) replace them.
|
*/

const redisPassword = env.get('REDIS_PASSWORD')

const queueConfig = {
  prefix: resolveQueuePrefix(env.get('QUEUE_PREFIX')),
  connection: {
    host: env.get('REDIS_HOST'),
    port: env.get('REDIS_PORT'),
    password: redisPassword ? redisPassword.release() : undefined,
    db: env.get('REDIS_DB'),
  },

  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 1000 },
  },

  // Transactional outbox reconciler settings. Provisional like the queue
  // numbers above, until load testing replaces them.
  outbox: {
    reconcileEveryMs: 60_000,
    graceMs: 30_000,
    batchCap: 500,
  },

  queues: {
    interactive: { concurrency: 20 },
    // QL-30: Telegram allows ~30 messages/second for the whole bot; the
    // outbound worker's limiter enforces that ceiling centrally (BullMQ
    // limiters are global across workers). Per-chat pacing (≥1s between
    // sends) rides the Redis-backed outbound state store instead.
    outbound: { concurrency: 10, limiter: { max: 30, duration: 1000 } },
    scheduled: { concurrency: 10 },
    background: { concurrency: 5 },
    // Two at most (QL-01): pictures sent together are read side by side.
    cpu: { concurrency: 2 },
    exec: { concurrency: 2 },
    maintenance: { concurrency: 1 },
  } satisfies Record<
    QueueName,
    { concurrency: number; limiter?: { max: number; duration: number } }
  >,
}

export type QueueConfig = Omit<typeof queueConfig, 'queues' | 'connection' | 'prefix'> & {
  prefix?: string
  /**
   * Redis connection. `username`/`tls` stay optional: the main queue
   * connection never sets them, while the dedicated exec connection
   * (K068-R3) forwards ACL username and TLS from `EXEC_REDIS_URL`.
   */
  connection: {
    host: string
    port: number
    password?: string
    username?: string
    tls?: boolean
    db: number
  }
  queues: Record<QueueName, { concurrency: number; limiter?: { max: number; duration: number } }>
}

export default queueConfig
