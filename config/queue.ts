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
    outbound: { concurrency: 10 },
    scheduled: { concurrency: 10 },
    background: { concurrency: 5 },
    cpu: { concurrency: 1 },
    exec: { concurrency: 2 },
    maintenance: { concurrency: 1 },
  } satisfies Record<QueueName, { concurrency: number }>,
}

export type QueueConfig = typeof queueConfig

export default queueConfig
