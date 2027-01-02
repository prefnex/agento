interface Reminder {
  nextFireAt: string | null
  /** An RRULE, or null for once. */
  recurrence: string | null
}

const REPEATED = new Set(['hourly', 'daily', 'weekly', 'monthly', 'yearly'])

function frequencyOf(rule: string): string {
  const frequency = /FREQ=([A-Z]+)/i.exec(rule)?.[1].toLowerCase() ?? ''
  return REPEATED.has(frequency) ? frequency : 'repeated'
}

const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

/**
 * What is coming, by its day: `today`, `tomorrow` or the day itself. What repeats is
 * together after that, by how often. The order inside a group stays.
 */
export function reminderGroups<Item extends Reminder>(
  reminders: readonly Item[],
  now: Date
): { group: string; items: Item[] }[] {
  const once = new Map<string, Item[]>()
  const repeated = new Map<string, Item[]>()
  for (const reminder of reminders) {
    const { nextFireAt, recurrence } = reminder
    const groups = recurrence ? repeated : once
    const group = recurrence
      ? frequencyOf(recurrence)
      : nextFireAt
        ? dayGroup(new Date(nextFireAt), now)
        : 'later'
    groups.set(group, [...(groups.get(group) ?? []), reminder])
  }
  return [...once, ...repeated].map(([group, items]) => ({ group, items }))
}

function dayGroup(date: Date, now: Date): string {
  const day = dayOf(date)
  const days = Math.round((day.getTime() - dayOf(now).getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  return days === 1 ? 'tomorrow' : `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`
}
