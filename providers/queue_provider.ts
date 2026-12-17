import type { ApplicationService } from '@adonisjs/core/types'
import queueConfig from '#config/queue'
import BullmqQueue from '#integrations/queue/bullmq_queue'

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

  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton('queue', () => {
      this.queue = new BullmqQueue(queueConfig)
      return this.queue
    })
  }

  async shutdown(): Promise<void> {
    await this.queue?.close()
  }
}
