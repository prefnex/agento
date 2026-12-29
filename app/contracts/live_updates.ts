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
   * Something of the user's was changed, by them, by the assistant or by a
   * background job: a task, a reminder, a file, a setting. Only the area is
   * sent (RT-03); an open screen reads its own data again.
   */
  accountChanged(_userId: string, _area: string): void {}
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

export type AccountChangedEvent = {
  type: 'account.changed'
  area: string
}

export type LiveUpdateEvent =
  ConversationDraftEvent | ConversationChangedEvent | AssistantChangedEvent | AccountChangedEvent

export function liveChannelForUser(userId: string): string {
  return `users/${userId}/live`
}
