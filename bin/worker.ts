/*
|--------------------------------------------------------------------------
| Worker entrypoint
|--------------------------------------------------------------------------
|
| The "worker.ts" file is the entrypoint for starting the background job
| worker process. It boots the application in the console environment
| (without the HTTP server) and serves the queues selected by the
| WORKER_QUEUES environment variable, or all queues when it is unset.
|
| On SIGTERM/SIGINT the worker first finishes the job in hand
| (stopWorkers), then closes its queues and connections, and only then
| terminates the application (OPS-21).
|
*/

await import('reflect-metadata')
const { Ignitor, prettyPrintError } = await import('@adonisjs/core/ignitor')

/**
 * URL to the application root. AdonisJS need it to resolve
 * paths to file and directories for scaffolding commands
 */
const APP_ROOT = new URL('../', import.meta.url)

/**
 * The importer is used to import files in context of the
 * application.
 */
const IMPORTER = (filePath: string) => {
  if (filePath.startsWith('./') || filePath.startsWith('../')) {
    return import(new URL(filePath, APP_ROOT).href)
  }
  return import(filePath)
}

const ignitor = new Ignitor(APP_ROOT, { importer: IMPORTER })
const app = ignitor
  .tap((application) => {
    application.booting(async () => {
      await import('#start/env')
    })
  })
  .createApp('console')

try {
  await app.init()
  await app.boot()

  const [{ default: env }, { default: queueConfig, parseWorkerQueues }] = await Promise.all([
    import('#start/env'),
    import('#config/queue'),
  ])

  const queue = await app.container.make('queue')
  const logger = await app.container.make('logger')

  await app.start(async () => {
    const queueNames = parseWorkerQueues(env.get('WORKER_QUEUES'))
    const { processRuntime } = await import('#services/system/process_runtime_service')
    processRuntime.configure({ role: 'worker', queues: queueNames })
    queue.startWorkers(queueNames)
    if (queueNames.includes('maintenance')) {
      await queue.schedule('queue.reconcile', queueConfig.outbox.reconcileEveryMs)
    }
    // K053/Q-06 boot reconciler: rebuild task scheduling from
    // Postgres state (a Redis wipe loses only BullMQ jobs).
    // Dynamic import matches this file's post-boot loading pattern:
    // app modules must not be evaluated before `app.boot()` settles.
    try {
      const runnerModule = await import('#services/tasks/task_runner_service')
      const runner = await app.container.make(runnerModule.default)
      await runner.reconcileOnBoot()
    } catch (error) {
      logger
        .use('app')
        .warn(
          { errName: error instanceof Error ? error.name : 'UnknownError' },
          'Task boot reconciliation failed; the per-minute sweeper will retry'
        )
    }
    logger.use('app').info(`Worker serving queues: ${queueNames.join(', ')}`)
  })

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) {
      return
    }
    shuttingDown = true
    logger.use('app').info('Worker shutting down: finishing jobs in hand')
    // Drain first (SO-13, OPS-21): readiness flips before workers stop,
    // while stopWorkers lets each job in hand finish (or hand back).
    const { processRuntime } = await import('#services/system/process_runtime_service')
    processRuntime.beginDrain()
    await queue.stopWorkers()
    await queue.close()
    await app.terminate()
    // A model's late answer, which a handed over session no longer waits for, can open a
    // database connection after this. It would keep the process, and the next one, waiting.
    process.exit()
  }

  process.on('SIGTERM', () => void shutdown())
  process.on('SIGINT', () => void shutdown())
} catch (error) {
  process.exitCode = 1
  await prettyPrintError(error)
  await ignitor.terminate().catch(() => undefined)
}
