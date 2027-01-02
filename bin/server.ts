/*
|--------------------------------------------------------------------------
| HTTP server entrypoint
|--------------------------------------------------------------------------
|
| The "server.ts" file is the entrypoint for starting the AdonisJS HTTP
| server. Either you can run this file directly or use the "serve"
| command to run this file and monitor file changes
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

new Ignitor(APP_ROOT, { importer: IMPORTER })
  .tap((app) => {
    app.booting(async () => {
      await import('#start/env')
    })
    /**
     * Graceful drain (SO-13, OPS-21): on SIGTERM the process first stops
     * accepting new intake — `/ready` answers 503 so the load balancer
     * leaves rotation — then waits (bounded by DRAIN_TIMEOUT_MS) for the
     * HTTP requests already in hand to finish, and only then terminates.
     * `/health` keeps answering liveness throughout.
     */
    let draining = false
    const drainAndTerminate = async () => {
      if (draining) {
        return
      }
      draining = true
      try {
        const [{ processRuntime }, { default: env }] = await Promise.all([
          import('#services/system/process_runtime_service'),
          import('#start/env'),
        ])
        processRuntime.beginDrain()
        await processRuntime.waitForIdle(env.get('DRAIN_TIMEOUT_MS') ?? 25_000)
      } catch {
        // Draining must never block exit: a failed drain falls through
        // to the normal terminate path below.
      }
      await app.terminate()
    }
    app.listen('SIGTERM', () => void drainAndTerminate())
    app.listenIf(app.managedByPm2, 'SIGINT', () => void drainAndTerminate())
  })
  .httpServer()
  .start()
  .catch((error) => {
    process.exitCode = 1
    prettyPrintError(error)
  })
