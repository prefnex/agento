import { useCallback, useEffect, useState } from 'react'
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import type { MessageWork } from '~/lib/work_steps'

/** A turn or a session whose end never arrived (live connection lost) stops showing. */
const WORK_LOST_MS = 180_000
/** The message that keeps the steps is on its way by then. */
const LEAVES_AFTER_MS = 4000

interface LiveWork {
  conversationId: string
  work: MessageWork
  isOver: boolean
  leavesAt: number
}

/**
 * What the assistant is doing now in the open conversation (ACC-52): a turn, and a
 * session on the user's computer beside it. Work that is over stays until `settle`,
 * which the page calls when the message that keeps it is there, so nothing blinks.
 */
export function useLiveWork(conversationId: string | null): {
  works: Pick<LiveWork, 'work' | 'isOver'>[]
  settle: () => void
} {
  const [live, setLive] = useState<LiveWork[]>([])

  useEffect(
    () =>
      subscribeLiveEvents((event) => {
        if (event.type !== 'conversation.work') return
        const { conversationId: id, source, work } = event
        const isSame = (known: LiveWork) =>
          known.conversationId === id && known.work.source === source
        setLive((current) =>
          work
            ? [
                ...current.filter((known) => !isSame(known)),
                { conversationId: id, work, isOver: false, leavesAt: Date.now() + WORK_LOST_MS },
              ]
            : current.map((known) =>
                isSame(known)
                  ? { ...known, isOver: true, leavesAt: Date.now() + LEAVES_AFTER_MS }
                  : known
              )
        )
      }),
    []
  )

  useEffect(() => {
    if (live.length === 0) return
    const next = Math.min(...live.map(({ leavesAt }) => leavesAt))
    const timer = window.setTimeout(
      () => setLive((current) => current.filter(({ leavesAt }) => leavesAt > Date.now())),
      Math.max(0, next - Date.now()) + 10
    )
    return () => window.clearTimeout(timer)
  }, [live])

  const settle = useCallback(
    () =>
      setLive((current) =>
        current.some(({ isOver }) => isOver) ? current.filter(({ isOver }) => !isOver) : current
      ),
    []
  )

  return {
    works: live.filter((known) => known.conversationId === conversationId),
    settle,
  }
}
