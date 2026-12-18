import { BaseTransformer } from '@adonisjs/core/transformers'
import type { DateTime } from 'luxon'

export interface ClosedAccountResource {
  closedAt: DateTime | null
  purgeAfter: DateTime | null
}

export interface ClosedAccountData {
  closedAt: string | null
  purgeAfter: string | null
}

/**
 * Serializes the closed-account recovery screen props (WEB-20, ACC-12).
 */
export default class ClosedAccountTransformer extends BaseTransformer<ClosedAccountResource> {
  toObject(): ClosedAccountData {
    return {
      closedAt: this.resource.closedAt?.toISO() ?? null,
      purgeAfter: this.resource.purgeAfter?.toISO() ?? null,
    }
  }
}
