import type { ApplicationService } from '@adonisjs/core/types'
import queueConfig from '#config/queue'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import BullmqQueue from '#integrations/queue/bullmq_queue'
import RedisOutboundStateStore from '#integrations/queue/redis_outbound_state_store'

declare module '@adonisjs/core/types' {
  export interface ContainerBindings {
    queue: BullmqQueue
  }
}

/**
 * Registers the BullMQ queue integration (ARC-21) as the `queue` container
 * singleton. The singleton is created lazily on first resolve and does not
 * connect to Redis until a job is enqueued or a worker starts; on app
 * shutdown its queues and connections are closed if it was ever resolved.
 */
export default class QueueProvider {
  private queue: BullmqQueue | undefined
  private outboundStateStore: RedisOutboundStateStore | undefined

  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton('queue', () => {
      this.queue = new BullmqQueue(queueConfig)
      return this.queue
    })
    // Outbound pacing/replay state (QL-30): Redis-backed so reservations
    // and sent markers are atomic across worker processes. The client
    // connects lazily on first use, like the queue itself.
    this.app.container.singleton(OutboundStateStore, () => {
      this.outboundStateStore = new RedisOutboundStateStore(queueConfig)
      return this.outboundStateStore
    })
  }

  async shutdown(): Promise<void> {
    this.outboundStateStore?.close()
    await this.queue?.close()
  }
}
