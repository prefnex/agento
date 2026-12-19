import { BaseTransformer } from '@adonisjs/core/transformers'

/** Structural view of a standing approval row for the settings panel. */
export interface StandingApprovalResource {
  id: string
  actionType: string
  counterparty: string | null
  amountCapMinor: string | null
  currency: string | null
  constraints: unknown
  expiresAt: { toISO(): string | null }
  createdAt: { toISO(): string | null }
}

export type StandingConstraintsData = {
  weekdays?: number[]
  hoursStart?: string
  hoursEnd?: string
  timezone?: string
}

export type StandingApprovalData = {
  id: string
  actionType: string
  counterparty: string | null
  amountCapMinor: number | null
  currency: string | null
  constraints: StandingConstraintsData | null
  expiresAt: string | null
  createdAt: string | null
}

function constraintsOf(value: unknown): StandingConstraintsData | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const record = value as Record<string, unknown>
  const out: StandingConstraintsData = {}
  if (Array.isArray(record.weekdays)) {
    out.weekdays = record.weekdays.filter((day): day is number => typeof day === 'number')
  }
  if (typeof record.hoursStart === 'string') {
    out.hoursStart = record.hoursStart
  }
  if (typeof record.hoursEnd === 'string') {
    out.hoursEnd = record.hoursEnd
  }
  if (typeof record.timezone === 'string') {
    out.timezone = record.timezone
  }
  return out
}

export type StandingApprovalsData = {
  standingApprovals: StandingApprovalData[]
}

export interface StandingApprovalsResource {
  standingApprovals: StandingApprovalResource[]
}

/** Serializes the owner's standing pre-approvals for the settings panel (APR-23). */
export default class StandingApprovalsTransformer extends BaseTransformer<StandingApprovalsResource> {
  toObject(): StandingApprovalsData {
    return {
      standingApprovals: this.resource.standingApprovals.map((standing) => ({
        id: standing.id,
        actionType: standing.actionType,
        counterparty: standing.counterparty,
        amountCapMinor: standing.amountCapMinor !== null ? Number(standing.amountCapMinor) : null,
        currency: standing.currency,
        constraints: constraintsOf(standing.constraints),
        expiresAt: standing.expiresAt.toISO(),
        createdAt: standing.createdAt.toISO(),
      })),
    }
  }
}
