import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Monitor from '#models/monitor'

export interface NewMonitorRecord {
  userId: string
  kind: string
  condition: Record<string, unknown>
  connectionId: string | null
  targetUrl: string | null
  /** Postgres interval text, e.g. `15 minutes` / `1 day`. */
  checkEvery: string
  nextCheckAt: DateTime | null
  endsAt: DateTime | null
  lastStateHash: Buffer | null
  lastStateText: string | null
  expiryAskedAt: DateTime | null
  standingApprovalId: string | null
  status: string
}

export interface MonitorPatch {
  condition?: Record<string, unknown>
  checkEvery?: string
  nextCheckAt?: DateTime | null
  endsAt?: DateTime | null
  lastStateHash?: Buffer | null
  lastStateText?: string | null
  expiryAskedAt?: DateTime | null
  status?: string
  /** K062-R8 stop provenance: user | connection | expired. */
  stoppedReason?: string | null
}

export { intervalToMinutes, minutesToInterval } from '#models/monitor'

/**
 * Monitors (K057, database.md §7): Postgres is the source of
 * truth for schedules; BullMQ delayed jobs are a derived wake-up
 * rebuilt from `next_check_at` by the reconciler after any Redis
 * loss (Q-06). Check advance is a conditional update keyed on
 * the expected `next_check_at`, so a replayed check job can
 * never alert twice for the same occurrence (Q-03, MON-06).
 */
export default class MonitorRepository {
  create(record: NewMonitorRecord, trx?: TransactionClientContract): Promise<Monitor> {
    return Monitor.create(
      {
        userId: record.userId,
        kind: record.kind,
        condition: record.condition,
        connectionId: record.connectionId,
        targetUrl: record.targetUrl,
        checkEvery: record.checkEvery,
        nextCheckAt: record.nextCheckAt,
        endsAt: record.endsAt,
        lastStateHash: record.lastStateHash,
        lastStateText: record.lastStateText,
        expiryAskedAt: record.expiryAskedAt,
        standingApprovalId: record.standingApprovalId,
        status: record.status,
      },
      { client: trx }
    )
  }

  async findByIdForUser(
    userId: string,
    monitorId: string,
    trx?: TransactionClientContract
  ): Promise<Monitor | null> {
    return (
      (await Monitor.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('id', monitorId)
        .first()) ?? null
    )
  }

  /** Any owner's row by id (the check job + reconciler read side). */
  async findById(monitorId: string, trx?: TransactionClientContract): Promise<Monitor | null> {
    return (await Monitor.query({ client: trx }).where('id', monitorId).first()) ?? null
  }

  /** The owner's alerting monitors (digest rows ride their own read). */
  findForUser(userId: string, trx?: TransactionClientContract): Promise<Monitor[]> {
    return Monitor.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', '<>', 'digest')
      .orderByRaw(
        `CASE WHEN status = 'active' THEN 0 WHEN status = 'expired' THEN 1 ELSE 2 END,
         ends_at ASC NULLS LAST,
         created_at DESC`
      )
  }

  /** The owner's single active digest row (MON-05), if enabled. */
  async findActiveDigestForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<Monitor | null> {
    return (
      (await Monitor.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('kind', 'digest')
        .where('status', 'active')
        .first()) ?? null
    )
  }

  countActiveForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    return Monitor.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', '<>', 'digest')
      .where('status', 'active')
      .count('* as total')
      .then((rows) => Number(rows[0].$extras.total))
  }

  /** Every active monitor with a scheduled check (the Q-06 reconciler). */
  findActiveScheduled(limit = 500, trx?: TransactionClientContract): Promise<Monitor[]> {
    return Monitor.query({ client: trx })
      .where('status', 'active')
      .whereNotNull('next_check_at')
      .orderBy('next_check_at', 'asc')
      .limit(limit)
  }

  private patchData(patch: MonitorPatch): Record<string, unknown> {
    const data: Record<string, unknown> = {}
    if (patch.condition !== undefined) data.condition = patch.condition
    if (patch.checkEvery !== undefined) data.checkEvery = patch.checkEvery
    if (patch.nextCheckAt !== undefined) data.nextCheckAt = patch.nextCheckAt?.toJSDate() ?? null
    if (patch.endsAt !== undefined) data.endsAt = patch.endsAt?.toJSDate() ?? null
    if (patch.lastStateHash !== undefined) data.lastStateHash = patch.lastStateHash
    if (patch.lastStateText !== undefined) data.lastStateText = patch.lastStateText
    if (patch.expiryAskedAt !== undefined)
      data.expiryAskedAt = patch.expiryAskedAt?.toJSDate() ?? null
    if (patch.status !== undefined) data.status = patch.status
    if (patch.stoppedReason !== undefined) data.stoppedReason = patch.stoppedReason
    return data
  }

  async update(
    monitorId: string,
    patch: MonitorPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Monitor.query({ client: trx })
      .where('id', monitorId)
      .update(this.patchData(patch))
    return updated > 0
  }

  /**
   * Conditional check advance (Q-03): the patch lands only while
   * the row still sits on the expected check instant and is
   * active — a replayed or superseded check job matches nothing
   * and the caller alerts/actions nothing.
   */
  async advanceCheck(
    monitorId: string,
    expectedNextCheckAt: DateTime | null,
    patch: MonitorPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = Monitor.query({ client: trx }).where('id', monitorId).where('status', 'active')
    if (expectedNextCheckAt) {
      query.where('next_check_at', expectedNextCheckAt.toJSDate())
    } else {
      query.whereNull('next_check_at')
    }
    const [updated] = await query.update(this.patchData(patch))
    return updated > 0
  }

  async deleteById(monitorId: string, trx?: TransactionClientContract): Promise<boolean> {
    const [deleted] = await Monitor.query({ client: trx }).where('id', monitorId).delete()
    return deleted > 0
  }

  /** The owner's monitors bound to one connection (K062 cascade). */
  findByConnectionForUser(
    userId: string,
    connectionId: string,
    trx?: TransactionClientContract
  ): Promise<Monitor[]> {
    return Monitor.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('connection_id', connectionId)
      .orderBy('created_at', 'asc')
      .exec()
  }

  /** Owner-scoped wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await Monitor.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
