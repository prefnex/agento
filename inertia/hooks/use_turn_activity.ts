import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import type { AssistantClip } from '~/lib/assistant_expression'

/** A turn whose end never arrived (live connection lost) stops showing. */
const TURN_LOST_MS = 90_000
/** Events name no conversation: one belongs here when a message here still waits for its reply. */
const JUST_SENT_MS = 120_000

export type TurnActivity = 'thinking' | 'searching' | 'coding'

function workOf(expression: AssistantClip | null): TurnActivity | null {
  switch (expression) {
    case null:
    case 'approval':
    case 'problem':
      return null
    case 'searching':
    case 'coding':
      return expression
    default:
      return 'thinking'
  }
}

/**
 * What the assistant is doing about the last message of the open conversation, until its
 * reply starts. `begin` is for a message sent from here, which needs no live event.
 */
export function useTurnActivity(
  conversationId: string | null,
  waitingSince: string | null
): { activity: TurnActivity | null; begin: () => void } {
  const [turn, setTurn] = useState<{ conversationId: string; activity: TurnActivity } | null>(null)
  const latest = useRef({ conversationId, waitingSince })
  useEffect(() => {
    latest.current = { conversationId, waitingSince }
  })

  const begin = useCallback(() => {
    const { conversationId: id } = latest.current
    setTurn(id ? { conversationId: id, activity: 'thinking' } : null)
  }, [])

  useEffect(
    () =>
      subscribeLiveEvents((event) => {
        if (event.type !== 'assistant.expression' || event.source !== 'activity') return
        const activity = workOf(event.expression)
        const { conversationId: id, waitingSince: since } = latest.current
        const isWaiting = since !== null && Date.now() - Date.parse(since) < JUST_SENT_MS
        setTurn((current) => {
          if (!activity || !id) return null
          return current?.conversationId === id || isWaiting
            ? { conversationId: id, activity }
            : null
        })
      }),
    []
  )

  useEffect(() => {
    if (!turn) return
    const timer = window.setTimeout(() => setTurn(null), TURN_LOST_MS)
    return () => window.clearTimeout(timer)
  }, [turn])

  return { activity: turn?.conversationId === conversationId ? turn.activity : null, begin }
}
