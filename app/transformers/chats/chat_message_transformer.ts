import { BaseTransformer } from '@adonisjs/core/transformers'
import type { MessageWork, WorkSource } from '#contracts/message_work'
import type { ApprovalPreview } from '#contracts/approval_preview'
import type { ApprovalDetail } from '#services/approvals/approval_details'
import type { ApprovalOutcome } from '#services/approvals/approval_outcome'

/** An approval beyond its fields: what it is about, and how it ended (K136). */
export type ChatCardApproval = {
  preview: ApprovalPreview | null
  reversible: boolean
  expiresAt: string | null
  decidedAt: string | null
  decidedVia: string | null
  /** The channel it was answered from, when that was not the site or the app. */
  decidedChannel: string | null
  outcome: ApprovalOutcome | null
  /** Consent can still be taken back: nothing has started (APR-19). */
  canWithdraw: boolean
}

/**
 * Live-resolved card shown under a message (K042): only `type` + `id`
 * ever come from the stored stub; every other field is read live from
 * the approval/task row at render time (null when unresolved — the
 * client renders the neutral placeholder for those).
 */
export interface ChatCardResource {
  type: string
  id: string | null
  status: string | null
  actionType: string | null
  targetAccount: string | null
  recipient: string | null
  amountMinor: number | null
  currency: string | null
  title: string | null
  /** K046 forget_confirm: capped exact preview set (kind + label). */
  items?: Array<{ kind: string; label: string }>
  overflowCount?: number
  /** K110 approval: what will be done, and which texts may change first. */
  details?: ApprovalDetail[]
  approval?: ChatCardApproval
  /** K055 reminder (live-resolved): schedule facts for the card. */
  nextFireAt?: string | null
  recurrence?: string | null
  recurrenceLabel?: string | null
  snoozedUntil?: string | null
  /** K055-R2: delivered-occurrence snooze hint from the fire stub. */
  occurrenceAt?: string | null
  /** K056-R4: reminder kind (`self` | `third_party`) — the card hides snooze for third-party rows. */
  kind?: string | null
}

export type ChatCardData = {
  type: string
  id: string | null
  status: string | null
  actionType: string | null
  targetAccount: string | null
  recipient: string | null
  amountMinor: number | null
  currency: string | null
  title: string | null
  items?: Array<{ kind: string; label: string }>
  overflowCount?: number
  /** K110 approval: what will be done, and which texts may change first. */
  details?: ApprovalDetail[]
  approval?: ChatCardApproval
  /** K055 reminder (live-resolved): schedule facts for the card. */
  nextFireAt?: string | null
  recurrence?: string | null
  recurrenceLabel?: string | null
  snoozedUntil?: string | null
  /** K055-R2: delivered-occurrence snooze hint from the fire stub. */
  occurrenceAt?: string | null
  /** K056-R4: reminder kind (`self` | `third_party`) — the card hides snooze for third-party rows. */
  kind?: string | null
}

export interface ChatReplyRef {
  id?: string | null
  role: string
  excerpt: string
}

export interface ChatReactionChip {
  actor: string
  emoji: string | null
  fallback: string
}

/** The file of a message. Only a picture is kept, others leave their name (ACC-33). */
export interface ChatAttachment {
  name: string
  isImage: boolean
  /** To load it with, as a vault file. */
  pictureId: string | null
}

/** Plain enriched message row produced by the chats read service (K042, K083, K084). */
export interface ChatMessageResource {
  id: string
  role: string
  content: string | null
  createdAt: string | null
  card: ChatCardResource | null
  attachment?: ChatAttachment | null
  work?: MessageWork | null
  replyTo?: ChatReplyRef | null
  reactions?: ChatReactionChip[]
}

export type ChatWorkStepData = {
  kind: 'thinking' | 'tool' | 'device'
  name: string | null
  detail: string | null
  characters?: number
  status: 'running' | 'done' | 'failed'
  seconds: number | null
}

/** What the assistant did for the message, to open under it (ACC-52, ACC-53). */
export type ChatWorkData = {
  source: WorkSource
  status: 'running' | 'done' | 'failed' | 'stopped'
  seconds: number
  steps: ChatWorkStepData[]
}

export type ChatMessageData = {
  id: string
  role: string
  content: string | null
  createdAt: string | null
  card: ChatCardData | null
  attachment: ChatAttachment | null
  work: ChatWorkData | null
  replyTo: ChatReplyRef | null
  reactions: ChatReactionChip[]
}

/** One bubble of the `/chats/:id` history, oldest→newest. */
export default class ChatMessageTransformer extends BaseTransformer<ChatMessageResource> {
  toObject(): ChatMessageData {
    return {
      ...this.pick(this.resource, ['id', 'role', 'content', 'createdAt']),
      card: this.resource.card ? { ...this.resource.card } : null,
      attachment: this.resource.attachment ? { ...this.resource.attachment } : null,
      work: this.resource.work
        ? { ...this.resource.work, steps: this.resource.work.steps.map((step) => ({ ...step })) }
        : null,
      replyTo: this.resource.replyTo ? { ...this.resource.replyTo } : null,
      reactions: this.resource.reactions ? this.resource.reactions.map((r) => ({ ...r })) : [],
    }
  }
}
