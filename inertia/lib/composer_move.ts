/** The moves of the face that peeks over the message box (ACC-48). */
export type ComposerMove = 'poke' | 'dive' | 'type' | 'juggle' | 'hop' | 'rest'

/** What the moves answer to. Times are epoch milliseconds. */
export interface ComposerSignals {
  paused: boolean
  working: boolean
  typedAt: number
  sentAt: number
  pokedAt: number
  arrivedAt: number
  /** The chat has been quiet for so long that he sleeps. */
  asleep: boolean
}

/** How long each move that plays once takes; `app.css` has the same numbers. */
export const POKE_MS = 1_400
export const DIVE_MS = 2_600
export const HOP_MS = 1_200
const TYPING_MS = 2_500

/**
 * What he does now, most important first. A dive is never cut short, since
 * he may be at the far side of the box.
 */
export function resolveMove(s: ComposerSignals, now: number): ComposerMove | null {
  if (s.paused) return null
  if (now - s.sentAt < DIVE_MS) return 'dive'
  if (now - s.pokedAt < POKE_MS) return 'poke'
  if (now - s.typedAt < TYPING_MS) return 'type'
  if (s.working) return 'juggle'
  if (now - s.arrivedAt < HOP_MS) return 'hop'
  return s.asleep ? 'rest' : null
}
