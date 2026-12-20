import { test } from '@japa/runner'
import { runHealthChecks } from '#controllers/health_controller'

test.group('Health probe (OPS-07)', () => {
  test('runHealthChecks reports ok when postgres and redis succeed', async ({ assert }) => {
    const report = await runHealthChecks({
      pingPostgres: async () => {},
      pingRedis: async () => {},
    })
    assert.deepEqual(report, {
      status: 'ok',
      checks: {
        postgres: 'ok',
        redis: 'ok',
      },
    })
  })

  test('runHealthChecks reports degraded without leaking error messages or credentials', async ({
    assert,
  }) => {
    const report = await runHealthChecks({
      pingPostgres: async () => {
        throw new Error('connect ECONNREFUSED postgres://user:secret@127.0.0.1:5432/agento')
      },
      pingRedis: async () => {},
    })
    assert.deepEqual(report, {
      status: 'degraded',
      checks: {
        postgres: 'error',
        redis: 'ok',
      },
    })
    assert.notInclude(JSON.stringify(report), 'secret')
    assert.notInclude(JSON.stringify(report), 'postgres://')
  })

  test('GET /health is unauthenticated and returns JSON health status', async ({
    client,
    assert,
  }) => {
    const response = await client.get('/health')
    assert.oneOf(response.status(), [200, 503])
    const body = response.body() as {
      status: string
      checks: { postgres: string; redis: string }
    }
    assert.oneOf(body.status, ['ok', 'degraded'])
    assert.oneOf(body.checks.postgres, ['ok', 'error'])
    assert.oneOf(body.checks.redis, ['ok', 'error'])
  })
})
