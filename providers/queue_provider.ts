import type { ApplicationService } from '@adonisjs/core/types'
import queueConfig from '#config/queue'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import BullmqQueue from '#integrations/queue/bullmq_queue'
import RedisOutboundStateStore from '#integrations/queue/redis_outbound_state_store'
import RedisConversationLockStore from '#integrations/queue/redis_conversation_lock_store'
import execConfig from '#config/exec'
import { ExecTransport } from '#contracts/exec_transport'
import RedisExecTransport from '#integrations/queue/redis_exec_transport'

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
  private conversationLockStore: RedisConversationLockStore | undefined
  private execTransport: RedisExecTransport | undefined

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
    // Per-conversation turn locks (QL-13): Redis-backed so a
    // conversation's turns serialize across worker processes. The lock
    // is advisory — Postgres fencing remains the truth (DAC-44).
    this.app.container.singleton(ConversationLockStore, () => {
      this.conversationLockStore = new RedisConversationLockStore(queueConfig)
      return this.conversationLockStore
    })
    // Isolated exec transport (EX-12): BullMQ on the DEDICATED exec
    // Redis (`EXEC_REDIS_URL`), never the main one. The singleton is
    // lazy and opens no connection until first dispatch; unconfigured
    // it fails closed with the typed unavailable outcome.
    this.app.container.singleton(ExecTransport, () => {
      this.execTransport = new RedisExecTransport(execConfig.connection)
      return this.execTransport
    })
  }

  async shutdown(): Promise<void> {
    this.conversationLockStore?.close()
    this.outboundStateStore?.close()
    await this.execTransport?.close()
    await this.queue?.close()
  }
}
