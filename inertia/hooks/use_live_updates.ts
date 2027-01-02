import { useEffect } from 'react'
import { usePage, router as inertiaRouter } from '@inertiajs/react'
import { Transmit } from '@adonisjs/transmit-client'
import type { AssistantClip } from '~/lib/assistant_expression'
import type { MessageWork } from '~/lib/work_steps'

/** Mirrors `app/contracts/live_updates.ts` (K089/K091, T108). */
export type LiveUpdateEvent =
  | { type: 'conversation.draft'; conversationId: string; taskId: string; text: string }
  | { type: 'conversation.changed'; conversationId: string }
  | {
      type: 'conversation.work'
      conversationId: string
      source: MessageWork['source']
      /** Null when it is over: what is kept of it comes with the message. */
      work: MessageWork | null
    }
  | { type: 'assistant.changed' }
  | { type: 'account.changed'; area: string }
  | { type: 'assistant.expression'; source: 'activity'; expression: AssistantClip | null }
  | {
      type: 'assistant.expression'
      source: 'assistant'
      expression: AssistantClip
      hold: boolean
    }

export type LiveEventHandler = (event: LiveUpdateEvent) => void

const handlers = new Set<LiveEventHandler>()

/**
 * Subscribe to live events from anywhere under the app layouts (the
 * chats workspace uses this for draft bubbles and history reloads).
 * Returns the unsubscribe function.
 */
export function subscribeLiveEvents(handler: LiveEventHandler): () => void {
  handlers.add(handler)
  return () => {
    handlers.delete(handler)
  }
}

function emit(event: LiveUpdateEvent): void {
  for (const handler of handlers) {
    try {
      handler(event)
    } catch {
      // A broken subscriber never breaks the live stream for others.
    }
  }
}

/**
 * The one live subscription for the signed-in app (K091): mounted by
 * both authenticated layouts so a single Transmit connection serves
 * every page. Forwards every event to {@link subscribeLiveEvents}
 * subscribers and handles `assistant.changed` itself by reloading the
 * always-props that carry the assistant's name/avatar (RT-04).
 * Connection failure is silent — pages stay correct via their normal
 * reloads (RT-04).
 */
export function useLiveUpdates(): void {
  const page = usePage()
  const userId = (page.props.user as { id?: string } | undefined)?.id

  useEffect(() => {
    if (!userId) {
      return
    }
    let cancelled = false
    let transmit: Transmit | null = null
    let dispose: (() => void) | null = null
    let subscriptionRef: { delete: () => Promise<void> } | null = null
    try {
      transmit = new Transmit({ baseUrl: window.location.origin })
      const subscription = transmit.subscription(`users/${userId}/live`)
      subscriptionRef = subscription
      dispose = subscription.onMessage((event: LiveUpdateEvent) => {
        if (cancelled) {
          return
        }
        emit(event)
        if (event.type === 'assistant.changed') {
          inertiaRouter.reload({ only: ['assistantSummary', 'settingsData'] })
        }
      })
      subscription
        .create()
        .catch(() => {})
        .then(() => {
          if (cancelled) {
            subscription.delete().catch(() => {})
          }
        })
    } catch {
      // No live connection: pages refresh on their normal reloads.
    }
    return () => {
      cancelled = true
      dispose?.()
      subscriptionRef?.delete().catch(() => {})
      transmit?.close()
    }
  }, [userId])
}
