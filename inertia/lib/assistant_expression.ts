/** The character's clips, mirroring `ASSISTANT_EXPRESSIONS` in `app/contracts/live_updates.ts`. */
export type AssistantClip =
  | 'happy'
  | 'greeting'
  | 'listening'
  | 'thinking'
  | 'searching'
  | 'coding'
  | 'approval'
  | 'problem'
  | 'peeking'
  | 'bored'
  | 'yawning'
  | 'celebrating'
  | 'loving'
  | 'coffee'
  | 'reading'
  | 'running'
  | 'scared'
  | 'sleeping'

/** `idle` and `talking` are the live face, which follows the pointer; the rest are clips. */
export type CharacterExpression = AssistantClip | 'idle' | 'talking'

/** Everything the character reacts to. Times are epoch milliseconds. */
export interface CharacterSignals {
  paused: boolean
  approvalWaiting: boolean
  /** What the running turn last reported; null when no turn is running. */
  activity: { expression: AssistantClip; at: number } | null
  /** The assistant's own pick. `hold` keeps it until the next message. */
  chosen: { expression: AssistantClip; at: number; hold: boolean } | null
  turnEndedAt: number
  /** The reply being written right now. */
  reply: { kind: 'talking' | 'coding'; at: number } | null
  typedAt: number
  greetedAt: number
  pokedAt: number
  /** Last time the chat was used: typing, sending, a reply, or a poke. */
  usedAt: number
}

const TYPING_MS = 3_500
const GREETING_MS = 5_500
const POKE_MS = 4_000
const CHOSEN_MS = 8_000
const PROBLEM_MS = 12_000
/** A turn whose end never arrived (live connection lost) stops showing. */
const TURN_LOST_MS = 90_000

/** Quiet chat, by seconds since the last use. After the last entry he sleeps. */
const QUIET_TIMELINE: ReadonlyArray<{ until: number; expression: CharacterExpression }> = [
  { until: 45, expression: 'idle' },
  { until: 53, expression: 'peeking' },
  { until: 90, expression: 'idle' },
  { until: 103, expression: 'bored' },
  { until: 160, expression: 'idle' },
  { until: 174, expression: 'coffee' },
  { until: 220, expression: 'idle' },
  { until: 236, expression: 'reading' },
  { until: 290, expression: 'idle' },
  { until: 302, expression: 'yawning' },
]

export function quietExpression(quietMs: number): CharacterExpression {
  const seconds = quietMs / 1000
  return QUIET_TIMELINE.find((entry) => seconds < entry.until)?.expression ?? 'sleeping'
}

/**
 * What the character shows now (ACC-36), most important first: paused,
 * the user typing, the assistant's own pick, the running turn, how the
 * last turn ended, a poke or a greeting, then how quiet the chat is.
 */
export function resolveExpression(s: CharacterSignals, now: number): CharacterExpression {
  if (s.paused) {
    return 'sleeping'
  }
  const running =
    s.activity !== null &&
    s.activity.expression !== 'problem' &&
    s.activity.expression !== 'approval' &&
    now - s.activity.at < TURN_LOST_MS
      ? s.activity
      : null

  if (!running && now - s.typedAt < TYPING_MS) {
    return 'listening'
  }
  if (s.chosen) {
    const overtaken = running !== null && running.at > s.chosen.at
    const startsFadingAt = Math.max(s.chosen.at, s.turnEndedAt)
    if (!overtaken && (running || s.chosen.hold || now - startsFadingAt < CHOSEN_MS)) {
      const spoken =
        !s.chosen.hold && s.chosen.expression !== 'coding' && now - s.chosen.at >= CHOSEN_MS
      return spoken && s.reply ? s.reply.kind : s.chosen.expression
    }
  }
  if (s.reply && (!running || s.reply.at >= running.at)) {
    return s.reply.kind
  }
  if (running) {
    return running.expression
  }
  if (s.activity?.expression === 'problem' && now - s.activity.at < PROBLEM_MS) {
    return 'problem'
  }
  if (now - s.pokedAt < POKE_MS) {
    return 'happy'
  }
  if (now - s.greetedAt < GREETING_MS) {
    return 'greeting'
  }
  if (s.approvalWaiting) {
    return 'approval'
  }
  return quietExpression(now - s.usedAt)
}

/** Clips that would flash by if a quick tool replaced them at once. */
const MIN_SHOWN_MS: Partial<Record<CharacterExpression, number>> = {
  coding: 4_500,
  searching: 1_800,
  thinking: 1_200,
  happy: 2_500,
}

/** Whether `current`, on screen for `shownMs`, may give way yet. */
export function mayReplace(current: CharacterExpression, shownMs: number): boolean {
  return shownMs >= (MIN_SHOWN_MS[current] ?? 0)
}

/** A reply that is inside an open code block is programming work. */
export function replyKind(draft: string): 'talking' | 'coding' {
  return (draft.match(/```/g)?.length ?? 0) % 2 === 1 ? 'coding' : 'talking'
}
