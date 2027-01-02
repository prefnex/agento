import { test } from '@japa/runner'
import ProcessRuntimeService, {
  isPortableSessionDriver,
  parseProcessRole,
} from '#services/system/process_runtime_service'
import LocalRuntimeState from '#integrations/extensions/defaults/local_runtime_state'
import { scheduledJobSchedulerId } from '#integrations/queue/bullmq_queue'
import { resolveTrustProxy } from '#config/app'
import { resolveQueuePrefix } from '#config/queue'

test.group('Process runtime and drain (K153)', () => {
  test('AC: a draining process finishes the request in hand and refuses new intake', async ({
    assert,
  }) => {
    const runtime = new ProcessRuntimeService({ role: 'web', queues: ['interactive'] })
    const release = runtime.trackRequest()

    runtime.beginDrain()

    assert.isFalse(runtime.acceptsIntake())
    assert.equal(runtime.snapshot().readiness, 'draining')
    assert.equal(runtime.snapshot().activeRequests, 1)

    let idle = false
    const waiting = runtime.waitForIdle(5_000).then((done) => {
      idle = done
      return done
    })
    await Promise.race([waiting, new Promise((resolve) => setTimeout(resolve, 20))])
    assert.isFalse(idle)

    release()
    assert.isTrue(await waiting)
    assert.equal(runtime.snapshot().activeRequests, 0)
  })

  test('AC: waitForIdle times out instead of hanging shutdown', async ({ assert }) => {
    const runtime = new ProcessRuntimeService()
    const release = runtime.trackJob()
    runtime.beginDrain()
    assert.isFalse(await runtime.waitForIdle(10))
    release()
    assert.isTrue(await runtime.waitForIdle(10))
  })

  test('AC: no sticky session — a peer stays accepting after this process drains', async ({
    assert,
  }) => {
    const draining = new ProcessRuntimeService({ sessionPortable: true })
    const peer = new ProcessRuntimeService({ sessionPortable: true })

    draining.beginDrain()

    assert.isFalse(draining.acceptsIntake())
    assert.isTrue(peer.acceptsIntake())
    assert.isTrue(peer.snapshot().sessionPortable)
    assert.isTrue(isPortableSessionDriver('cookie'))
    assert.isTrue(isPortableSessionDriver('database'))
    assert.isFalse(isPortableSessionDriver('memory'))
    assert.isFalse(isPortableSessionDriver(undefined))
  })

  test('default RuntimeState contract reports local role and drain state', async ({ assert }) => {
    const runtime = new ProcessRuntimeService({ role: 'worker', queues: ['scheduled'] })
    const contract = new LocalRuntimeState(runtime)

    const before = await contract.getState()
    assert.equal(before.role, 'worker')
    assert.equal(before.readiness, 'accepting')
    assert.deepEqual([...before.queues], ['scheduled'])

    await contract.beginDrain()
    const after = await contract.getState()
    assert.equal(after.readiness, 'draining')
    assert.isFalse(after.acceptingIntake)
    assert.isDefined(after.drainingSince)
  })

  test('singleton scheduled jobs use one stable scheduler id across workers', async ({
    assert,
  }) => {
    assert.equal(scheduledJobSchedulerId('queue.reconcile'), 'queue.reconcile')
    assert.equal(scheduledJobSchedulerId(' queue.reconcile '), 'queue.reconcile')
    assert.equal(
      scheduledJobSchedulerId('queue.reconcile'),
      scheduledJobSchedulerId('queue.reconcile')
    )
    assert.throws(() => scheduledJobSchedulerId('   '))
  })

  test('role, trusted proxy and queue prefix parsing stay safe by default', async ({ assert }) => {
    assert.equal(parseProcessRole(undefined), 'web')
    assert.equal(parseProcessRole('worker'), 'worker')
    assert.throws(() => parseProcessRole('bogus'))

    assert.equal(resolveTrustProxy(undefined), false)
    assert.equal(resolveTrustProxy('  '), false)
    assert.deepEqual(resolveTrustProxy('10.0.0.1, 10.0.0.2'), ['10.0.0.1', '10.0.0.2'])

    // Unset keeps the existing prefix so queued work survives a rolling deploy.
    assert.equal(resolveQueuePrefix(undefined), 'bull')
    assert.equal(resolveQueuePrefix('{agento}'), '{agento}')
  })
})
