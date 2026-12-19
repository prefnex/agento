import { Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { loadExecutorConfig } from './config.js'
import { RedisSeenStore } from './dedupe.js'
import { createExecHandler } from './handler.js'
import { EXEC_WIRE_VERSION } from './protocol.js'
import { DockerContainerRunner } from './runner.js'

/**
 * Agento executor service (T305, EX-10..EX-19): a standalone minimal
 * service in its own image. It polls the `exec` queue on the
 * DEDICATED exec Redis, runs each request in an ephemeral container,
 * and returns the result record as the BullMQ job's return value for
 * the core worker's dispatcher to poll.
 *
 * It holds no Postgres connection, no master key, and no application
 * env (EX-11 — startup refuses if any is present), and its Redis
 * access is limited to the exec transport keys (EX-12): the queue
 * itself plus `exec:seen:<requestId>` dedupe markers.
 *
 * Run: `EXEC_REDIS_URL=redis://... node dist/index.js`
 * Gates: `npm run typecheck`, `npm run lint`, `npm test`.
 */

async function main(): Promise<void> {
  const config = loadExecutorConfig()
  const redisConnection = config.redisConnection
  const connection = new Redis({
    host: redisConnection.host,
    port: redisConnection.port,
    username: redisConnection.username,
    password: redisConnection.password,
    tls: redisConnection.tls ? {} : undefined,
    db: redisConnection.db,
    maxRetriesPerRequest: null,
  })
  connection.on('error', () => {})
  const seen = new RedisSeenStore(redisConnection, config.dedupeTtlSeconds)
  const runner = new DockerContainerRunner(config)
  const handler = createExecHandler({
    runner,
    seen,
    log: (event, requestId, toolName) => {
      process.stdout.write(
        `${JSON.stringify({ event, requestId, toolName, level: config.logLevel })}\n`
      )
    },
  })

  const worker = new Worker(
    config.queueName,
    async (job) => {
      // Version gate (QL-24): only the current wire version runs;
      // anything else fails the job (attempts=1) without executing.
      const data: unknown = job.data
      if (
        data === null ||
        typeof data !== 'object' ||
        !('v' in data) ||
        data.v !== EXEC_WIRE_VERSION
      ) {
        throw new Error(`unsupported exec payload version`)
      }
      return handler({ name: job.name, data })
    },
    { connection, concurrency: config.concurrency }
  )
  worker.on('error', (error) => {
    process.stderr.write(
      `${JSON.stringify({ event: 'exec.worker_error', error: error.message })}\n`
    )
  })

  const shutdown = async (): Promise<void> => {
    await worker.close()
    await seen.close()
    try {
      await connection.quit()
    } catch {
      connection.disconnect()
    }
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  process.stdout.write(
    `${JSON.stringify({ event: 'exec.started', queue: config.queueName, concurrency: config.concurrency })}\n`
  )
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ event: 'exec.fatal', error: error instanceof Error ? error.message : 'unknown' })}\n`
  )
  process.exit(1)
})
