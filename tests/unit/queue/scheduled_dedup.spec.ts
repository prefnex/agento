import { test } from '@japa/runner'
import BullmqQueue from '#integrations/queue/bullmq_queue'
import queueConfig from '#config/queue'
import { reconcileOutboxJob } from '#jobs/queue/reconcile_outbox'

test.group('Singleton scheduled job across two workers (K153)', () => {
  test('AC: registering the same schedule from two workers yields one scheduler', async ({
    assert,
  }) => {
    const first = new BullmqQueue(queueConfig)
    const second = new BullmqQueue(queueConfig)
    first.register(reconcileOutboxJob)
    second.register(reconcileOutboxJob)

    try {
      await first.schedule('queue.reconcile', queueConfig.outbox.reconcileEveryMs)
      // A second worker replaying the same registration updates the
      // existing scheduler instead of creating a duplicate tick.
      await second.schedule('queue.reconcile', queueConfig.outbox.reconcileEveryMs)

      const schedulers = await first.getQueue('maintenance').getJobSchedulers()
      assert.lengthOf(
        schedulers.filter((entry) => entry.key === 'queue.reconcile'),
        1
      )
    } finally {
      await first.close()
      await second.close()
    }
  }).timeout(20000)
})
