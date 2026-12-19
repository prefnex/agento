/**
 * The per-chat pacing key shared by the delivery service (enqueue-time
 * reservation) and the outbound job (dispatch-time claim): one stored
 * timestamp per chat, whichever process writes it.
 */
export function outboundChatKey(channel: string, externalChatId: string): string {
  return `${channel}:${externalChatId}`
}

export type TryReserveChatSlotResult =
  { reserved: true; slotMs: number } | { reserved: false; retryAfterMs: number }

export type ClaimReservedSlotResult =
  { claimed: true; atMs: number } | { claimed: false; readyAtMs: number }

/**
 * Ephemeral outbound-delivery state (QL-30 pacing + replay guard): the
 * last reserved/sent slot per chat, completed delivery keys, and the
 * global send window used by streaming. This is queue-local
 * bookkeeping, not source-of-truth data — the Postgres outbox remains
 * the durable record (T401 QL-20), so losing this state only costs
 * pacing precision, never a message.
 *
 * This abstract class is the container token (ARC-21). The production
 * implementation is Redis-backed (integrations/queue), so pacing and
 * replay markers are safe across multiple worker processes; the
 * in-memory implementation remains for tests. Every operation is
 * atomic per key (Lua), so concurrent reservers cannot double-book a
 * slot. (The bot-wide 30/s ceiling additionally rides BullMQ's worker
 * limiter, which is global across workers.)
 */
export abstract class OutboundStateStore {
  /** The recorded external id for a completed delivery key, or `null`. */
  abstract getSentMarker(deliveryKey: string, nowMs: number): Promise<string | null>
  /** Records a delivery key as completed until `nowMs + ttlMs`. */
  abstract setSentMarker(
    deliveryKey: string,
    externalMessageId: string,
    nowMs: number,
    ttlMs: number
  ): Promise<void>
  /**
   * Reserves the next pacing slot for a chat at or after `nowMs` and
   * returns the reserved timestamp (enqueue-time reservation — the one
   * reservation authority; dispatch only claims it).
   */
  abstract reserveChatSlot(chatKey: string, nowMs: number, spacingMs: number): Promise<number>
  /**
   * Atomically claims a slot for a legacy (unreserved) dispatch: only
   * when the chat is due one now; otherwise reports the wait.
   */
  abstract tryReserveChatSlot(
    chatKey: string,
    nowMs: number,
    spacingMs: number
  ): Promise<TryReserveChatSlotResult>
  /**
   * Claims a previously reserved slot at dispatch: never before
   * `reservedAtMs`, and never inside `spacingMs` of the last stamped
   * send (post-outage catch-up still honors per-chat spacing).
   */
  abstract claimReservedSlot(
    chatKey: string,
    reservedAtMs: number,
    nowMs: number,
    spacingMs: number
  ): Promise<ClaimReservedSlotResult>
  /** Stamps an actual send time (monotonic: never moves a slot back). */
  abstract stampChatSend(chatKey: string, nowMs: number): Promise<void>
  /**
   * Takes a token from the global send window (QL-30 bot-wide ceiling
   * for direct/streamed sends): resolves to `nowMs` when a token is
   * available now, otherwise the next window's start.
   */
  abstract acquireGlobalSlot(nowMs: number, limit: number, windowMs: number): Promise<number>
}
