import logger from '@adonisjs/core/services/logger'
import type { AssistantExpressionUpdate, LiveUpdates, LiveWork } from '#contracts/live_updates'
import { liveChannelForUser } from '#contracts/live_updates'

/** The slice of the Transmit adapter this integration needs. */
export interface TransmitBroadcaster {
  broadcast: (channel: string, payload: Record<string, unknown>) => void
}

/**
 * Transmit-backed {@link LiveUpdates} (T108): one private channel per
 * user, typed events only. A broadcast failure must never break the
 * turn that triggered it (RT-04: the page re-reads props on reload
 * regardless), so every failure is logged and swallowed here — callers
 * in services stay plain.
 */
export default class TransmitLiveUpdates implements LiveUpdates {
  constructor(private transmit: TransmitBroadcaster) {}

  conversationDraft(userId: string, conversationId: string, taskId: string, text: string): void {
    this.broadcast(userId, {
      type: 'conversation.draft',
      conversationId,
      taskId,
      text,
    })
  }

  conversationChanged(userId: string, conversationId: string): void {
    this.broadcast(userId, {
      type: 'conversation.changed',
      conversationId,
    })
  }

  assistantChanged(userId: string): void {
    this.broadcast(userId, {
      type: 'assistant.changed',
    })
  }

  assistantExpression(userId: string, update: AssistantExpressionUpdate): void {
    this.broadcast(userId, {
      type: 'assistant.expression',
      ...update,
    })
  }

  accountChanged(userId: string, area: string): void {
    this.broadcast(userId, {
      type: 'account.changed',
      area,
    })
  }

  conversationWork(userId: string, conversationId: string, work: LiveWork): void {
    this.broadcast(userId, { type: 'conversation.work', conversationId, ...work })
  }

  deviceCommand(userId: string, commandId: string): void {
    this.broadcast(userId, { type: 'device.command', commandId })
  }

  private broadcast(userId: string, payload: Record<string, unknown>): void {
    try {
      this.transmit.broadcast(liveChannelForUser(userId), payload)
    } catch (error) {
      logger
        .use('app')
        .warn(
          { err: error, userId, eventType: payload.type },
          'Live update broadcast failed; the page will refresh on its next reload'
        )
    }
  }
}
