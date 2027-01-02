import { test } from '@japa/runner'
import { processRuntime } from '#services/system/process_runtime_service'

test.group('Readiness probe and drain (K153)', () => {
  test('GET /ready is unauthenticated and reports ready with local role only', async ({
    client,
    assert,
  }) => {
    processRuntime.reset()
    const response = await client.get('/ready')
    assert.oneOf(response.status(), [200, 503])
    const body = response.body() as Record<string, unknown>
    assert.include(['ready', 'not_ready'], body.status as string)
    assert.isString(body.role)
    const serialized = JSON.stringify(body)
    assert.notInclude(serialized, 'postgres://')
    assert.notInclude(serialized, 'secret')
  })

  test('AC: draining answers 503 on /ready, refuses new intake, /health still answers', async ({
    client,
    assert,
  }) => {
    processRuntime.reset()
    const release = processRuntime.trackRequest()
    try {
      processRuntime.beginDrain()

      // The request already in hand is untouched and completes normally.
      assert.equal(processRuntime.snapshot().activeRequests, 1)
      release()
      assert.isTrue(await processRuntime.waitForIdle(1_000))

      const ready = await client.get('/ready')
      assert.equal(ready.status(), 503)
      assert.equal((ready.body() as { status: string }).status, 'draining')

      const health = await client.get('/health')
      assert.oneOf(health.status(), [200, 503])
      assert.oneOf((health.body() as { status: string }).status, ['ok', 'degraded'])

      const intake = await client.get('/')
      assert.equal(intake.status(), 503)
    } finally {
      release()
      processRuntime.reset()
    }
  })
})
