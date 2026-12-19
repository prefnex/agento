import { Writable } from 'node:stream'
import { test } from '@japa/runner'
import { Logger } from '@adonisjs/core/logger'
import loggerConfig from '#config/logger'

const SK_SECRET = 'sk-proj-logscrubber0123456789'
const BEARER_SECRET = 'Bearer abcdef0123456789tokentoken'

/**
 * Builds the REAL configured app logger (config/logger.ts, including
 * its scrub hook) over a capture stream, so the assertions run through
 * the exact pipeline production logging uses (K041, SCR-05).
 */
function captureLogger(): { logger: Logger<any>; lines: () => string } {
  const chunks: string[] = []
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString())
      callback()
    },
  })
  const appConfig = loggerConfig.loggers.app
  const logger = new Logger({
    ...appConfig,
    enabled: true,
    level: 'info',
    destination,
    transport: undefined,
  } as unknown as typeof appConfig)
  return { logger, lines: () => chunks.join('') }
}

test.group('Log scrubber through the real logger config (SCR-05)', () => {
  test('redacts a secret in the log message', ({ assert }) => {
    const { logger, lines } = captureLogger()

    logger.info(`provider call failed for ${SK_SECRET}`)

    const output = lines()
    assert.notInclude(output, SK_SECRET)
    assert.include(output, '[redacted]')
    assert.include(output, 'provider call failed')
  })

  test('redacts secrets in metadata objects and nested values', ({ assert }) => {
    const { logger, lines } = captureLogger()

    logger.info(
      {
        userId: 'u-1',
        apiKey: SK_SECRET,
        nested: { authorization: BEARER_SECRET, note: `key is ${SK_SECRET}` },
      },
      'metadata scrub check'
    )

    const output = lines()
    assert.notInclude(output, SK_SECRET)
    assert.notInclude(output, 'abcdef0123456789tokentoken')
    assert.include(output, 'metadata scrub check')
    assert.include(output, 'u-1')
  })

  test('redacts secrets in error objects', ({ assert }) => {
    const { logger, lines } = captureLogger()

    logger.error({ err: new Error(`upstream rejected ${BEARER_SECRET}`) }, 'call failed')

    const output = lines()
    assert.notInclude(output, 'abcdef0123456789tokentoken')
    assert.include(output, 'call failed')
  })

  test('K041-Q4: the secretId row reference passes through, a bare secret key does not', ({
    assert,
  }) => {
    const { logger, lines } = captureLogger()
    const secretId = '01a28c8d-5737-7000-8000-000000000001'

    logger.warn({ providerId: 'p-1', secretId, reason: 'host_mismatch' }, 'BYOK refused')
    logger.warn({ secret: SK_SECRET }, 'bare secret key')

    const output = lines()
    assert.include(output, secretId)
    assert.notInclude(output, SK_SECRET)
  })

  test('ordinary log lines pass through untouched', ({ assert }) => {
    const { logger, lines } = captureLogger()

    logger.info({ userId: 'u-2', route: '/settings/secrets' }, 'opened secrets page')

    const output = lines()
    assert.include(output, 'opened secrets page')
    assert.include(output, '/settings/secrets')
    assert.notInclude(output, '[redacted]')
  })
})
