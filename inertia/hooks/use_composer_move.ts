import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { quietExpression } from '~/lib/assistant_expression'
import { resolveMove, type ComposerMove, type ComposerSignals } from '~/lib/composer_move'

const TICK_MS = 200
/** One move melts into the next in this long, whatever he was in the middle of. */
const BLEND_MS = 220
const LONG_AGO = Number.NEGATIVE_INFINITY

function isStill(): boolean {
  return (
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'reduced'
  )
}

/**
 * The move of the face on the message box, from what happens in the chat
 * (ACC-48). `sends` counts the messages that left the box. The part of him
 * that moves is `[data-blend]` inside `root`: whatever pose a move leaves
 * it in, it goes on from there.
 */
export function useComposerMove({
  root,
  paused,
  working,
  text,
  sends,
}: {
  root: RefObject<HTMLElement | null>
  paused: boolean
  working: boolean
  text: string
  sends: number
}): { move: ComposerMove | null; poke: () => void } {
  const [move, setMove] = useState<ComposerMove | null>(null)
  const shown = useRef<ComposerMove | null>(null)
  const signals = useRef<ComposerSignals | null>(null)

  /** Last time the chat was used. */
  const usedAt = useRef(0)

  const refresh = useCallback(() => {
    if (!signals.current) return
    const now = Date.now()
    // The same time as the character in the panel.
    signals.current.asleep = quietExpression(now - usedAt.current) === 'sleeping'
    const next = isStill() ? null : resolveMove(signals.current, now)
    if (next === shown.current) return
    shown.current = next
    // Only the first keyframe is given: it ends wherever the next move is by then.
    root.current?.querySelectorAll<HTMLElement>('[data-blend]').forEach((node) => {
      const { transform } = getComputedStyle(node)
      if (transform !== 'none') {
        node.animate([{ transform }, {}], { duration: BLEND_MS, easing: 'ease-out' })
      }
    })
    setMove(next)
  }, [root])

  useEffect(() => {
    signals.current = {
      paused: false,
      working: false,
      typedAt: LONG_AGO,
      sentAt: LONG_AGO,
      pokedAt: LONG_AGO,
      arrivedAt: LONG_AGO,
      asleep: false,
    }
    usedAt.current = Date.now()
    const timer = window.setInterval(refresh, TICK_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    if (signals.current) signals.current.paused = paused
  }, [paused])

  const lastText = useRef(text)
  useEffect(() => {
    const s = signals.current
    if (s && text !== lastText.current && text) {
      s.typedAt = usedAt.current = Date.now()
    }
    lastText.current = text
  }, [text])

  const lastSends = useRef(sends)
  useEffect(() => {
    const s = signals.current
    if (s && sends !== lastSends.current) {
      s.sentAt = usedAt.current = Date.now()
      s.typedAt = LONG_AGO
    }
    lastSends.current = sends
  }, [sends])

  useEffect(() => {
    const s = signals.current
    if (s && s.working !== working) {
      s.working = working
      usedAt.current = Date.now()
      if (!working) s.arrivedAt = usedAt.current
    }
  }, [working])

  const poke = useCallback(() => {
    if (signals.current) {
      signals.current.pokedAt = usedAt.current = Date.now()
      refresh()
    }
  }, [refresh])

  return { move, poke }
}
