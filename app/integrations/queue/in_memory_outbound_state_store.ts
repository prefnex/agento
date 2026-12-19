import {
  OutboundStateStore,
  type ClaimReservedSlotResult,
  type TryReserveChatSlotResult,
} from '#contracts/outbound_state_store'

/**
 * In-memory {@link OutboundStateStore} for tests (production binds the
 * Redis implementation). Each method's check-and-set runs synchronously
 * (no `await` between read and write), mirroring the Redis Lua
 * atomicity. State is lost on restart — acceptable for queue-local
 * bookkeeping (see the contract).
 */
export default class InMemoryOutboundStateStore extends OutboundStateStore {
  private sentMarkers = new Map<string, { externalMessageId: string; expiresAtMs: number }>()
  /** Last enqueue-time reserved slot per chat. */
  private reservedSlots = new Map<string, number>()
  /** Last actual-send stamp per chat (claims and completions). */
  private sentSlots = new Map<string, number>()
  private globalWindows = new Map<number, number>()

  async getSentMarker(deliveryKey: string, nowMs: number): Promise<string | null> {
    const marker = this.sentMarkers.get(deliveryKey)
    if (!marker) {
      return null
    }
    if (marker.expiresAtMs <= nowMs) {
      this.sentMarkers.delete(deliveryKey)
      return null
    }
    return marker.externalMessageId
  }

  async setSentMarker(
    deliveryKey: string,
    externalMessageId: string,
    nowMs: number,
    ttlMs: number
  ): Promise<void> {
    this.sentMarkers.set(deliveryKey, { externalMessageId, expiresAtMs: nowMs + ttlMs })
  }

  async reserveChatSlot(chatKey: string, nowMs: number, spacingMs: number): Promise<number> {
    const lastReserved = this.reservedSlots.get(chatKey)
    const lastSent = this.sentSlots.get(chatKey)
    let slot = nowMs
    if (lastReserved !== undefined) {
      slot = Math.max(slot, lastReserved + spacingMs)
    }
    if (lastSent !== undefined) {
      slot = Math.max(slot, lastSent + spacingMs)
    }
    this.reservedSlots.set(chatKey, slot)
    return slot
  }

  async tryReserveChatSlot(
    chatKey: string,
    nowMs: number,
    spacingMs: number
  ): Promise<TryReserveChatSlotResult> {
    const lastSent = this.sentSlots.get(chatKey)
    if (lastSent !== undefined && nowMs < lastSent + spacingMs) {
      return { reserved: false, retryAfterMs: lastSent + spacingMs - nowMs }
    }
    this.sentSlots.set(chatKey, nowMs)
    return { reserved: true, slotMs: nowMs }
  }

  async claimReservedSlot(
    chatKey: string,
    reservedAtMs: number,
    nowMs: number,
    spacingMs: number
  ): Promise<ClaimReservedSlotResult> {
    if (nowMs < reservedAtMs) {
      return { claimed: false, readyAtMs: reservedAtMs }
    }
    const lastSent = this.sentSlots.get(chatKey)
    if (lastSent !== undefined && nowMs < lastSent + spacingMs) {
      return { claimed: false, readyAtMs: lastSent + spacingMs }
    }
    this.sentSlots.set(chatKey, nowMs)
    return { claimed: true, atMs: nowMs }
  }

  async stampChatSend(chatKey: string, nowMs: number): Promise<void> {
    const last = this.sentSlots.get(chatKey)
    if (last === undefined || nowMs > last) {
      this.sentSlots.set(chatKey, nowMs)
    }
  }

  async acquireGlobalSlot(nowMs: number, limit: number, windowMs: number): Promise<number> {
    const windowIndex = Math.floor(nowMs / windowMs)
    const count = (this.globalWindows.get(windowIndex) ?? 0) + 1
    this.globalWindows.set(windowIndex, count)
    if (count <= limit) {
      return nowMs
    }
    return (windowIndex + 1) * windowMs
  }
}
