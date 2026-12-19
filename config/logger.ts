import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig, syncDestination, targets } from '@adonisjs/core/logger'
import { scrubSecretsInValue } from '#services/secrets/secret_patterns'

const loggerConfig = defineConfig({
  /**
   * Default logger name used by ctx.logger and app logger calls.
   */
  default: 'app',

  loggers: {
    app: {
      /**
       * Toggle this logger on/off.
       */
      enabled: true,

      /**
       * Logger name shown in log records.
       */
      name: env.get('APP_NAME'),

      /**
       * Minimum level to output (trace, debug, info, warn, error, fatal).
       */
      level: env.get('LOG_LEVEL'),

      /**
       * Log scrubber (SCR-05): credential-shaped values are redacted
       * from messages, metadata and error objects before anything is
       * written. Pattern-based (see `secret_patterns.ts`): known key
       * prefixes, bearer tokens and credential assignments — arbitrary
       * high-entropy strings with no credential shape are the documented
       * limit and pass through.
       */
      hooks: {
        logMethod(args, method) {
          const scrubbed = args.map((arg) => scrubSecretsInValue(arg))
          method.apply(this, scrubbed as typeof args)
        },
      },

      /**
       * Use sync destination in non-production for immediate flush.
       */
      destination: !app.inProduction ? await syncDestination() : undefined,

      /**
       * Configure where logs are written.
       */
      transport: {
        targets: [targets.file({ destination: 1 })],
      },
    },
  },
})

export default loggerConfig

/**
 * Inferring types for the list of loggers you have configured
 * in your application.
 */
declare module '@adonisjs/core/types' {
  export interface LoggersList extends InferLoggers<typeof loggerConfig> {}
}
