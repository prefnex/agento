/** The thing an action is about, as its own service names it. */
export interface ApprovalSubject {
  kind: 'file' | 'email' | 'event' | 'post' | 'page'
  title: string | null
  /** Who an email is from. */
  from?: string | null
  /** ISO date-times, or ISO dates for a whole day. */
  start?: string | null
  end?: string | null
  /** Bytes. */
  size?: number | null
}

export interface ApprovalOverlap {
  title: string | null
  start: string
  end: string
}

/**
 * What a tool call will touch, read from the service before the user is
 * asked (APR-05, APR-06, APR-07, APR-13). It is for the card only: never
 * part of the approved payload or its hash, and never given to the model,
 * since a file's name or an email's subject is written by somebody else.
 */
export interface ApprovalPreview {
  account?: string | null
  /** The Facebook Page it happens on. */
  place?: string | null
  subject?: ApprovalSubject | null
  overlaps?: ApprovalOverlap[]
}
