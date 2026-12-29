import type { ApplicationService } from '@adonisjs/core/types'
import queueConfig from '#config/queue'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import { ApiStateStore } from '#contracts/api_state_store'
import BullmqQueue from '#integrations/queue/bullmq_queue'
import RedisOutboundStateStore from '#integrations/queue/redis_outbound_state_store'
import RedisConversationLockStore from '#integrations/queue/redis_conversation_lock_store'
import RedisPinnedToolsStore from '#integrations/queue/redis_pinned_tools_store'
import RedisApiStateStore from '#integrations/queue/redis_api_state_store'
import execConfig from '#config/exec'
import { ExecTransport } from '#contracts/exec_transport'
import RedisExecTransport from '#integrations/queue/redis_exec_transport'
import ExecDispatcherService from '#services/execution/exec_dispatcher_service'
import ExecSettingsService from '#services/settings/exec_settings_service'
import ActivityService from '#services/activity/activity_service'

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
  private pinnedToolsStore: RedisPinnedToolsStore | undefined
  private apiStateStore: RedisApiStateStore | undefined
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
    // Daily per-user pinned tools cache (K086, AG-19): Redis-backed
    // with 24h TTL; Postgres task_steps remains the truth.
    this.app.container.singleton(PinnedToolsStore, () => {
      this.pinnedToolsStore = new RedisPinnedToolsStore(queueConfig)
      return this.pinnedToolsStore
    })
    // Short-lived API sign-in and device state (T109 API-14).
    this.app.container.singleton(ApiStateStore, () => {
      this.apiStateStore = new RedisApiStateStore(queueConfig)
      return this.apiStateStore
    })
    // Isolated exec transport (EX-12): BullMQ on the DEDICATED exec
    // Redis (`EXEC_REDIS_URL`), never the main one. The singleton is
    // lazy and opens no connection until first dispatch; unconfigured
    // it fails closed with the typed unavailable outcome.
    this.app.container.singleton(ExecTransport, () => {
      this.execTransport = new RedisExecTransport(execConfig.connection)
      return this.execTransport
    })
    // K068-R6: the dispatcher is a process singleton so its
    // `exec_max_concurrent` permit pool and in-process dedupe set
    // actually bind across every runner/turn in this process.
    // Deps resolve async (ApprovalDispatchGuard precedent) so a
    // swapped ExecTransport binding is honored at first resolve.
    this.app.container.singleton(ExecDispatcherService, async () => {
      const transport = await this.app.container.make(ExecTransport)
      const settings = await this.app.container.make(ExecSettingsService)
      const activity = await this.app.container.make(ActivityService)
      return new ExecDispatcherService(transport, settings, activity)
    })
  }

  async shutdown(): Promise<void> {
    this.apiStateStore?.close()
    this.pinnedToolsStore?.close()
    this.conversationLockStore?.close()
    this.outboundStateStore?.close()
    await this.execTransport?.close()
    await this.queue?.close()
  }
}
