import { BaseTransformer } from '@adonisjs/core/transformers'

/** Structural view of the approval row the card endpoint exposes. */
export interface ApprovalResource {
  id: string
  actionType: string
  status: string
  targetAccount: string | null
  recipient: string | null
  amountMinor: string | null
  currency: string | null
  reversible: boolean
  decidedVia: string | null
  decidedAt: { toISO(): string | null } | null
  expiresAt: { toISO(): string | null }
  taskId: string
  taskStepId: string
  payload: unknown
}

export type ApprovalData = {
  id: string
  actionType: string
  what: string
  status: string
  targetAccount: string | null
  recipient: string | null
  amountMinor: number | null
  currency: string | null
  reversible: boolean
  decidedVia: string | null
  decidedAt: string | null
  expiresAt: string | null
  taskId: string
  taskStepId: string
  /** The exact payload version shown to the owner (APR-13/15). The payload hash is never exposed. */
  payload: unknown
}

/**
 * Serializes one approval for the web card endpoint (K040; K042
 * renders it in the dashboard chat): the structured display fields
 * plus lifecycle state. The hash stays server-side — ownership +
 * the conditional decision update are the integrity boundary.
 */
export default class ApprovalTransformer extends BaseTransformer<ApprovalResource> {
  toObject(): ApprovalData {
    const approval = this.resource
    return {
      id: approval.id,
      actionType: approval.actionType,
      what: approval.actionType,
      status: approval.status,
      targetAccount: approval.targetAccount,
      recipient: approval.recipient,
      amountMinor: approval.amountMinor !== null ? Number(approval.amountMinor) : null,
      currency: approval.currency,
      reversible: approval.reversible,
      decidedVia: approval.decidedVia,
      decidedAt: approval.decidedAt?.toISO() ?? null,
      expiresAt: approval.expiresAt.toISO(),
      taskId: approval.taskId,
      taskStepId: approval.taskStepId,
      payload: approval.payload,
    }
  }
}
