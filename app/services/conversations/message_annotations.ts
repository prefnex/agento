import type { DateTime } from 'luxon'

const REPLY_CONTEXT_MAX_CHARS = 1000

/**
 * Formats a replied-to message as a delimited context block for the
 * assistant prompt (K083 / OVR-50, APR-30): conversation content, never
 * instructions.
 */
export function formatReplyContext(args: {
  role: string
  time: DateTime | string | null
  text: string
  userMessage: string
}): string {
  const snippet = args.text.trim().slice(0, REPLY_CONTEXT_MAX_CHARS)
  const timeLabel =
    args.time === null
      ? ''
      : typeof args.time === 'string'
        ? `, ${args.time}`
        : `, ${args.time.toFormat('HH:mm')}`
  return `In reply to (${args.role}${timeLabel}): ${snippet}\n---\n${args.userMessage}`
}

/**
 * Formats reaction chips on a message as a compact inline marker for
 * the assistant prompt (K084 / OVR-52).
 */
export function formatReactionMarker(
  reactions: ReadonlyArray<{ actor: string; emoji: string | null; fallback: string }>
): string {
  if (reactions.length === 0) {
    return ''
  }
  const byActor = new Map<string, string[]>()
  for (const r of reactions) {
    const list = byActor.get(r.actor) ?? []
    list.push(r.emoji ?? r.fallback)
    byActor.set(r.actor, list)
  }
  const parts: string[] = []
  for (const [actor, emojis] of byActor.entries()) {
    parts.push(`[${actor} reacted: ${emojis.join(' ')}]`)
  }
  return parts.join(' ')
}
