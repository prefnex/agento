/**
 * What an approval is about, for the card its owner decides on
 * (APR-13): the fields of the exact version being approved, in the
 * order the assistant gave them. Internal ids stay out; the full
 * payload is on `GET /approvals/:id`.
 */
export interface ApprovalDetail {
  key: string
  value: string
  /** The owner may change this text before approving (APR-14). */
  editable: boolean
}

const EDITABLE_KEYS = new Set([
  'to',
  'subject',
  'title',
  'summary',
  'body',
  'message',
  'content',
  'description',
  'start',
  'end',
  'publishAt',
  'emailAddress',
  'role',
])

const INTERNAL_KEY = /^(?:id|reversible)$|Ids?$/

function display(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(display).filter(Boolean).join(', ')
  }
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value)
  }
  return value === null || value === undefined ? '' : String(value)
}

function entriesOf(payload: unknown): Array<[string, unknown]> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? Object.entries(payload)
    : []
}

export function approvalDetails(payload: unknown): ApprovalDetail[] {
  return entriesOf(payload)
    .filter(([key]) => !INTERNAL_KEY.test(key))
    .map(([key, value]) => ({
      key,
      value: display(value),
      editable: typeof value === 'string' && EDITABLE_KEYS.has(key),
    }))
    .filter(({ value }) => value !== '')
}

/** The payload with the owner's texts in it. Anything the card didn't offer is ignored. */
export function withEdits(
  payload: unknown,
  edits: Record<string, string>
): Record<string, unknown> {
  const editable = new Set(
    approvalDetails(payload)
      .filter((detail) => detail.editable)
      .map(({ key }) => key)
  )
  return Object.fromEntries(
    entriesOf(payload).map(([key, value]) => [
      key,
      editable.has(key) && edits[key]?.trim() ? edits[key] : value,
    ])
  )
}
