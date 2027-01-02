import type { DateTime } from 'luxon'
import type { MessageWork, WorkStep } from '#contracts/message_work'
import type { DeviceSessionKind, ScreenControlEndReason } from '#contracts/screen_control'
import { openNote, sealNote } from '#services/conversations/message_work_seal'

interface SessionStep {
  readonly input: unknown
  readonly status: string
  readonly createdAt: DateTime
}

interface Session {
  readonly userId: string
  readonly kind: DeviceSessionKind
  readonly startedAt: DateTime
}

/** Looking is how it works, not something it did: the picture after each step shows that. */
const NOT_A_STEP: ReadonlySet<string> = new Set(['screenshot'])

/** Why a step is taken, encrypted until the session ends. Dropped when it quotes what is typed (DC-19). */
export function sealedNote(
  userId: string,
  note: string | undefined,
  typed: string | null = null
): { note?: string } {
  const words = typed?.trim()
  return note && !(words && note.includes(words)) ? { note: sealNote(userId, note) } : {}
}

/** The steps of a session as its message shows them (T301 AG-20). */
export function sessionWork(
  { userId, kind, startedAt }: Session,
  steps: readonly SessionStep[],
  now: DateTime,
  reason: ScreenControlEndReason | null
): MessageWork | null {
  const shown: WorkStep[] = steps.flatMap(({ input, status, createdAt }, index) => {
    const { type, characters, note } = (input ?? {}) as Record<string, unknown>
    if (typeof type !== 'string' || NOT_A_STEP.has(type)) {
      return []
    }
    const isRunning = status === 'executing' && reason === null
    const until = steps[index + 1]?.createdAt ?? now
    return [
      {
        kind: 'device' as const,
        name: type,
        detail: openNote(userId, note),
        ...(typeof characters === 'number' ? { characters } : {}),
        status: isRunning
          ? ('running' as const)
          : status === 'succeeded'
            ? ('done' as const)
            : ('failed' as const),
        seconds: isRunning ? null : Math.max(0, Math.round(until.diff(createdAt).as('seconds'))),
      },
    ]
  })
  if (shown.length === 0) {
    return null
  }
  return {
    source: kind === 'work' ? 'work' : 'screen',
    status:
      reason === null
        ? 'running'
        : reason === 'completed'
          ? 'done'
          : reason === 'stopped'
            ? 'stopped'
            : 'failed',
    seconds: Math.max(0, Math.round(now.diff(startedAt).as('seconds'))),
    steps: shown,
  }
}
