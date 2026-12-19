import { scope } from '@adonisjs/lucid/orm'
import { ConnectionSchema } from '#database/schema'

/** Access levels (INT-10), mirrored by the migration CHECK. */
export const CONNECTION_ACCESS_LEVELS = ['read', 'write'] as const
export type ConnectionAccessLevel = (typeof CONNECTION_ACCESS_LEVELS)[number]

/** The per-connection ask exception (APR-25): null = user default. */
export const CONNECTION_ASK_LEVELS = ['sensitive', 'always'] as const
export type ConnectionAskLevel = (typeof CONNECTION_ASK_LEVELS)[number]

/** Link lifecycle (database.md §5), mirrored by the migration CHECK. */
export const CONNECTION_STATUSES = ['active', 'stopped', 'revoked'] as const
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number]

/**
 * One linked external account (INT-01/05): owned by exactly one user,
 * unique per (user, connector, external account), starting `read`
 * (INT-11). Tokens never live here — they are K041 user secrets bound
 * by `connection_id` (CN-05); this row carries only grant metadata.
 */
export default class Connection extends ConnectionSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  /** The granted OAuth scopes as a string list (jsonb may read back raw). */
  get grantedScopeList(): string[] {
    const scopes: unknown = this.grantedScopes
    return Array.isArray(scopes) ? scopes.filter((s): s is string => typeof s === 'string') : []
  }
}
