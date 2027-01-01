import type { ApprovalCardData, ApprovalDetail } from '~/components/chats/approval/approval_kinds'
import { formatDate } from '~/lib/format'

export const DATE_KEYS = new Set(['start', 'end', 'publishAt'])
export const LONG_KEYS = new Set(['body', 'message', 'content', 'description'])
export const ROLES = ['reader', 'commenter', 'writer'] as const

const ORDER = [
  'to',
  'emailAddress',
  'role',
  'cc',
  'bcc',
  'subject',
  'title',
  'summary',
  'body',
  'message',
  'content',
  'start',
  'end',
  'publishAt',
  'description',
]

/** As a person reads them. They are stored in no order of their own. */
export function inOrder(details: ApprovalDetail[]): ApprovalDetail[] {
  const place = ({ key }: ApprovalDetail) =>
    ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length
  return [...details].sort((a, b) => place(a) - place(b))
}

/** The fields by name. */
export function fieldsOf(card: ApprovalCardData): Partial<Record<string, string>> {
  return Object.fromEntries((card.details ?? []).map(({ key, value }) => [key, value]))
}

/** A day alone, with no time: it is the same day in every time zone. */
export const isDayOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

export function dateText(
  value: string,
  locale: string,
  options: Intl.DateTimeFormatOptions
): string {
  if (Number.isNaN(Date.parse(value))) {
    return value
  }
  return formatDate(value, locale, isDayOnly(value) ? { ...options, timeZone: 'UTC' } : options)
}

export const DAY_AND_TIME = {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
} as const
export const DAY = { weekday: 'long', day: 'numeric', month: 'long' } as const
export const TIME = { hour: 'numeric', minute: '2-digit' } as const

/** What a date and time box takes: the time here, with no zone. */
export function toBoxValue(value: string): string {
  const date = new Date(value)
  if (isDayOnly(value) || Number.isNaN(date.getTime())) {
    return value
  }
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

/** Back to an exact time. One that was not touched stays exactly as it was. */
export function fromBoxValue(boxed: string, original: string): string {
  if (boxed === toBoxValue(original) || isDayOnly(original)) {
    return boxed === toBoxValue(original) ? original : boxed
  }
  const date = new Date(boxed)
  return Number.isNaN(date.getTime()) ? original : date.toISOString()
}
