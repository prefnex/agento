import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { ConversationLockStore } from '#contracts/conversation_lock_store'

/** Lock TTL while a turn runs (QL-13): renewed at a third of the TTL. */
export const CONVERSATION_LOCK_TTL_MS = 60_000
export const CONVERSATION_LOCK_RENEW_INTERVAL_MS = CONVERSATION_LOCK_TTL_MS / 3

/**
 * One acquired conversation lock. `lost` flips when a renewal finds
 * the token no longer owns the lock (expiry + takeover): the holder
 * must stop before its next write — Postgres fencing then rejects
 * whatever it already queued (DAC-44).
 */
export interface ConversationLockHandle {
  conversationId: string
  key: string
  token: string
  lost: boolean
}

/**
 * The per-conversation turn lock (QL-10/QL-13): conversations are
 * processed one turn at a time, serialized by a Redis lock with a TTL
 * renewed while the turn runs. The lock is advisory only — the
 * fencing truth lives in Postgres (the run repository checks that
 * this turn's task is still the conversation's latest before writes),
 * so an expired-lock takeover can never let a zombie turn land a
 * reply (DAC-44).
 */
@inject()
export default class ConversationLockService {
  constructor(private lockStore: ConversationLockStore) {}

  /** The Redis key for a conversation's turn lock. */
  lockKey(conversationId: string): string {
    return `conversation:lock:${conversationId}`
  }

  /** Takes the lock for one turn, or `null` when another turn holds it. */
  async acquire(conversationId: string): Promise<ConversationLockHandle | null> {
    const key = this.lockKey(conversationId)
    const token = randomUUID()
    const acquired = await this.lockStore.acquire(key, token, CONVERSATION_LOCK_TTL_MS, Date.now())
    return acquired ? { conversationId, key, token, lost: false } : null
  }

  /**
   * Extends the lock's TTL. Returns (and records on the handle) whether
   * this holder still owns it; a lost lock is logged keyed, never
   * silently re-taken — the turn must abort instead.
   */
  async renew(handle: ConversationLockHandle): Promise<boolean> {
    if (handle.lost) {
      return false
    }
    const renewed = await this.lockStore.renew(
      handle.key,
      handle.token,
      CONVERSATION_LOCK_TTL_MS,
      Date.now()
    )
    if (!renewed) {
      handle.lost = true
      logger
        .use('app')
        .warn(
          { conversationId: handle.conversationId, reason: 'conversation_lock_lost' },
          'Conversation lock renewal lost ownership; the turn must abort before writing'
        )
    }
    return renewed
  }

  /**
   * Renews the lock on an interval while the turn runs; returns the
   * stop function (always call it on turn end, before release).
   * Renewal failures mark the handle lost through {@link renew}; the
   * interval itself never throws.
   */
  startAutoRenewal(
    handle: ConversationLockHandle,
    intervalMs: number = CONVERSATION_LOCK_RENEW_INTERVAL_MS
  ): () => void {
    const timer = setInterval(() => {
      void this.renew(handle).catch((error: unknown) => {
        handle.lost = true
        logger.use('app').warn(
          {
            conversationId: handle.conversationId,
            reason: 'conversation_lock_renew_failed',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Conversation lock renewal failed; the turn must abort before writing'
        )
      })
    }, intervalMs)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  /** Releases the lock when this handle still owns it. */
  async release(handle: ConversationLockHandle): Promise<void> {
    await this.lockStore.release(handle.key, handle.token)
  }
}
