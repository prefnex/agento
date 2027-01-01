import { scope } from '@adonisjs/lucid/orm'
import type { ApprovalPreview } from '#contracts/approval_preview'
import { ApprovalSchema } from '#database/schema'

/** The 6 approval states (database.md §6), mirrored by the migration CHECK. */
export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'edited',
  'expired',
  'withdrawn',
] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]

export const APPROVAL_DECISION_VIAS = ['dashboard', 'channel'] as const
export type ApprovalDecidedVia = (typeof APPROVAL_DECISION_VIAS)[number]

export default class Approval extends ApprovalSchema {
  declare preview: ApprovalPreview | null

  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
