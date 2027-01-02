import type { MessageWork, WorkSource } from '#contracts/message_work'

/**
 * Live site updates (T108 RT-07): the broadcast surface services use to
 * tell an open dashboard page that something changed, without knowing
 * anything about the transport. The production implementation is
 * Transmit over SSE (app/integrations/live/); tests swap in a fake.
 *
 * Every event for a user rides ONE channel, `users/:userId/live`, so new
 * event kinds never open new channels. Payloads carry only what the page
 * needs in order to re-read its own props (RT-03/RT-04) — never content
 * beyond the in-progress draft text of the user's own reply, and never
 * secrets or another user's data.
 *
 * This abstract class is the container token (ARC-21).
 */
export abstract class LiveUpdates {
  /** The accumulated assistant draft text for a running turn. */
  abstract conversationDraft(
    userId: string,
    conversationId: string,
    taskId: string,
    text: string
  ): void

  /** A stored message changed the conversation; the page re-reads it. */
  abstract conversationChanged(userId: string, conversationId: string): void

  /**
   * The assistant's saved identity changed (name/avatar/preset/description,
   * K091): the event carries no profile fields (RT-03) — the page
   * re-reads them from its always-props.
   */
  abstract assistantChanged(userId: string): void

  /**
   * What the assistant's character should show right now (ACC-36): what
   * the running turn is doing, or a feeling the assistant picked itself.
   * Fire-and-forget and never stored — a page that missed it simply
   * shows its own idle character (RT-04).
   */
  abstract assistantExpression(userId: string, update: AssistantExpressionUpdate): void

  /**
   * Something of the user's was changed, by them, by the assistant or by a
   * background job: a task, a reminder, a file, a setting. Only the area is
   * sent (RT-03); an open screen reads its own data again.
   */
  accountChanged(_userId: string, _area: string): void {}

  /** What the assistant has done so far for the next message, or null when it is over (RT-10). */
  conversationWork(_userId: string, _conversationId: string, _work: LiveWork): void {}

  /** A device has a command to read (T306 DC-20). Never what it says. */
  deviceCommand(_userId: string, _commandId: string): void {}
}

/** The character's expressions, one clip each on the site. */
export const ASSISTANT_EXPRESSIONS = [
  'happy',
  'greeting',
  'listening',
  'thinking',
  'searching',
  'coding',
  'approval',
  'problem',
  'peeking',
  'bored',
  'yawning',
  'celebrating',
  'loving',
  'coffee',
  'reading',
  'running',
  'scared',
  'sleeping',
] as const

export type AssistantExpression = (typeof ASSISTANT_EXPRESSIONS)[number]

export type AssistantExpressionUpdate =
  | {
      /** The running turn: null once it ends with nothing left to show. */
      source: 'activity'
      expression: AssistantExpression | null
    }
  | {
      /** Picked by the assistant; `hold` keeps it until the user's next message. */
      source: 'assistant'
      expression: AssistantExpression
      hold: boolean
    }

export type ConversationDraftEvent = {
  type: 'conversation.draft'
  conversationId: string
  taskId: string
  text: string
}

export type ConversationChangedEvent = {
  type: 'conversation.changed'
  conversationId: string
}

export type AssistantChangedEvent = {
  type: 'assistant.changed'
}

export type AssistantExpressionEvent = {
  type: 'assistant.expression'
} & AssistantExpressionUpdate

export type AccountChangedEvent = {
  type: 'account.changed'
  area: string
}

/** A turn and a session on the computer can run at once in one chat. */
export type LiveWork = { source: WorkSource; work: MessageWork | null }

export type ConversationWorkEvent = {
  type: 'conversation.work'
  conversationId: string
} & LiveWork

export type DeviceCommandEvent = {
  type: 'device.command'
  commandId: string
}

export type LiveUpdateEvent =
  | ConversationDraftEvent
  | ConversationChangedEvent
  | AssistantChangedEvent
  | AssistantExpressionEvent
  | AccountChangedEvent
  | ConversationWorkEvent
  | DeviceCommandEvent

export function liveChannelForUser(userId: string): string {
  return `users/${userId}/live`
}
