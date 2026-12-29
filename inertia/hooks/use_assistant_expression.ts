import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import {
  mayReplace,
  quietExpression,
  replyKind,
  resolveExpression,
  type CharacterExpression,
  type CharacterSignals,
} from '~/lib/assistant_expression'

const TICK_MS = 400
/** Coming back to the tab after this long earns a greeting. */
const AWAY_MS = 60_000

type ComposerSignal = 'typing' | 'sent'
const composerHandlers = new Set<(signal: ComposerSignal) => void>()

/** The composer tells the character that the user is typing or has sent. */
export function notifyComposer(signal: ComposerSignal): void {
  for (const handler of composerHandlers) {
    handler(signal)
  }
}

/** He waves once per visit to the site, not on every page change. */
let greetedThisVisit = false

const LONG_AGO = Number.NEGATIVE_INFINITY

/**
 * Collects what the character reacts to (live turn events, the reply
 * draft, the composer, pokes, and quiet time) and returns the expression
 * to show. Without a live connection he still reacts to the user and to
 * quiet time (RT-04).
 */
export function useAssistantExpression({
  paused,
  approvalWaiting,
  draftText,
}: {
  paused: boolean
  approvalWaiting: boolean
  draftText: string | null
}): { expression: CharacterExpression; poke: () => void } {
  const [expression, setExpression] = useState<CharacterExpression>(paused ? 'sleeping' : 'idle')
  const signals = useRef<CharacterSignals | null>(null)
  const shown = useRef<{ expression: CharacterExpression; at: number }>({ expression, at: 0 })

  const refresh = useCallback((force = false) => {
    if (!signals.current) {
      return
    }
    const now = Date.now()
    const next = resolveExpression(signals.current, now)
    if (next === shown.current.expression) {
      return
    }
    if (!force && !mayReplace(shown.current.expression, now - shown.current.at)) {
      return
    }
    shown.current = { expression: next, at: now }
    setExpression(next)
  }, [])

  useEffect(() => {
    const now = Date.now()
    signals.current = {
      paused: false,
      approvalWaiting: false,
      activity: null,
      chosen: null,
      turnEndedAt: LONG_AGO,
      reply: null,
      typedAt: LONG_AGO,
      greetedAt: greetedThisVisit ? LONG_AGO : now,
      pokedAt: LONG_AGO,
      usedAt: now,
    }
    greetedThisVisit = true
    const s = signals.current

    const stopLive = subscribeLiveEvents((event) => {
      // Neither is the chat being used: he may go on drifting off.
      if (event.type === 'assistant.changed' || event.type === 'account.changed') {
        return
      }
      const at = Date.now()
      s.usedAt = at
      if (event.type === 'assistant.expression') {
        if (event.source === 'assistant') {
          s.chosen = { expression: event.expression, at, hold: event.hold }
        } else if (event.expression) {
          s.activity = { expression: event.expression, at }
          if (event.expression === 'thinking') {
            // A new turn, from any channel: the last pick is over.
            s.chosen = null
          }
          if (event.expression === 'problem' || event.expression === 'approval') {
            s.turnEndedAt = at
          }
        } else {
          s.activity = null
          s.turnEndedAt = at
        }
      }
      refresh()
    })

    const onComposer = (signal: ComposerSignal) => {
      const at = Date.now()
      s.usedAt = at
      if (signal === 'typing') {
        s.typedAt = at
      } else {
        s.typedAt = LONG_AGO
        s.chosen = null
        s.activity = { expression: 'thinking', at }
      }
      refresh(true)
    }
    composerHandlers.add(onComposer)

    let hiddenAt = 0
    const onVisibility = () => {
      const at = Date.now()
      if (document.hidden) {
        hiddenAt = at
      } else if (hiddenAt > 0 && at - hiddenAt > AWAY_MS) {
        s.greetedAt = at
        s.usedAt = at
        refresh(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    const timer = window.setInterval(refresh, TICK_MS)
    return () => {
      stopLive()
      composerHandlers.delete(onComposer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
    }
  }, [refresh])

  useEffect(() => {
    if (signals.current) {
      signals.current.paused = paused
      signals.current.approvalWaiting = approvalWaiting
    }
  }, [paused, approvalWaiting])

  useEffect(() => {
    if (signals.current) {
      signals.current.reply =
        draftText === null ? null : { kind: replyKind(draftText), at: Date.now() }
    }
  }, [draftText])

  /** A click: he laughs, or wakes up and waves if he was drifting off. */
  const poke = useCallback(() => {
    const s = signals.current
    if (!s) {
      return
    }
    const now = Date.now()
    if (quietExpression(now - s.usedAt) === 'idle' && !s.chosen?.hold) {
      s.pokedAt = now
    } else {
      s.greetedAt = now
    }
    s.chosen = null
    s.usedAt = now
    refresh(true)
  }, [refresh])

  return { expression, poke }
}
