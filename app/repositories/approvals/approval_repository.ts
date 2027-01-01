import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ApprovalPreview } from '#contracts/approval_preview'
import Approval, { type ApprovalDecidedVia, type ApprovalStatus } from '#models/approval'
import ApprovalDelivery from '#models/approval_delivery'
import StandingApproval from '#models/standing_approval'

export interface NewApprovalRecord {
  userId: string
  taskId: string
  taskStepId: string
  standingApprovalId?: string | null
  actionType: string
  payload: Record<string, unknown>
  payloadHash: Buffer
  /** What the service said it is about. Shown to the owner only. */
  preview?: ApprovalPreview | null
  targetAccount?: string | null
  recipient?: string | null
  amountMinor?: string | null
  currency?: string | null
  reversible?: boolean
  status: ApprovalStatus
  decidedVia?: ApprovalDecidedVia | null
  decidedChannelIdentityId?: string | null
  decidedAt?: DateTime | null
  expiresAt: DateTime
}

export interface NewApprovalDeliveryRecord {
  userId: string
  channelIdentityId?: string | null
}

export interface NewStandingApprovalRecord {
  userId: string
  actionType: string
  counterparty?: string | null
  amountCapMinor?: string | null
  currency?: string | null
  constraints?: Record<string, unknown> | null
  expiresAt: DateTime
}

export interface ApprovalDecisionPatch {
  status: ApprovalStatus
  decidedVia?: ApprovalDecidedVia | null
  decidedChannelIdentityId?: string | null
  decidedAt?: DateTime | null
}

/**
 * Approval rows for the approval layer (K040, P017): approvals,
 * their per-destination deliveries, and standing pre-approvals.
 * Every query is owner-scoped (IAM-12); the decision transition is a
 * conditional update (DAC-33) — the first answer wins (APR-24) and a
 * loser writes nothing.
 */
export default class ApprovalRepository {
  /** Owner approval count (K046 FGT-07 external-actions note). */
  async countForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Pending owner approvals (K057 digest section): decided rows never count. */
  async countPendingForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('status', 'pending')
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Approvals attached to the given tasks (K046 FGT-07 note). */
  async countForTasks(
    userId: string,
    taskIds: string[],
    trx?: TransactionClientContract
  ): Promise<number> {
    if (taskIds.length === 0) {
      return 0
    }
    const [row] = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('taskId', taskIds)
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }
  /** Per-task approval counts for the given tasks (K052 dashboard inspector). */
  async countForTasksGrouped(
    userId: string,
    taskIds: string[],
    trx?: TransactionClientContract
  ): Promise<Array<{ taskId: string; count: number }>> {
    if (taskIds.length === 0) {
      return []
    }
    const rows = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('taskId', taskIds)
      .groupBy('taskId')
      .count('* as total')
      .select('taskId')
    return rows.map((row) => ({
      taskId: row.taskId as string,
      count: Number(row.$extras.total ?? 0),
    }))
  }

  /** Approval id+actionType attached to the given tasks (K046 preview items). */
  async listForTasks(
    userId: string,
    taskIds: string[],
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; actionType: string }>> {
    if (taskIds.length === 0) {
      return []
    }
    const rows = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('taskId', taskIds)
      .select('id', 'actionType')
      .orderBy('createdAt', 'asc')
    return rows.map((row) => ({ id: row.id, actionType: row.actionType }))
  }

  /** Every approval id+actionType of the owner (K046 everything preview). */
  async listForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; actionType: string }>> {
    const rows = await Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .select('id', 'actionType')
      .orderBy('createdAt', 'asc')
    return rows.map((row) => ({ id: row.id, actionType: row.actionType }))
  }

  /** Every approval attached to one step, newest last (K053 runner reads). */
  listPendingForTask(userId: string, taskId: string): Promise<Approval[]> {
    return Approval.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .where('status', 'pending')
  }

  listForTaskStep(
    userId: string,
    taskId: string,
    taskStepId: string,
    trx?: TransactionClientContract
  ): Promise<Approval[]> {
    return Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('taskId', taskId)
      .where('taskStepId', taskStepId)
      .orderBy('createdAt', 'asc')
  }

  /** K066: approved approvals of one action type for the owner, newest first (fire-time re-verification). */
  listApprovedByActionForUser(
    userId: string,
    actionType: string,
    trx?: TransactionClientContract
  ): Promise<Approval[]> {
    return Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('actionType', actionType)
      .where('status', 'approved')
      .orderBy('createdAt', 'desc')
      .exec()
  }

  /** K066-R6: every approved approval of one action type across owners (reconciler sweep). */
  listApprovedByAction(actionType: string, trx?: TransactionClientContract): Promise<Approval[]> {
    return Approval.query({ client: trx })
      .where('actionType', actionType)
      .where('status', 'approved')
      .orderBy('createdAt', 'asc')
      .exec()
  }

  /**
   * K066-R3 idempotent-fire claim: a conditional update stamping
   * BOTH decided_at and expires_at to the claim instant — the
   * equality pair is the consumed marker (natural values never
   * coincide: decision time vs window end are distinct events).
   * Fires only when the row still carries the expected stamps and
   * is still approved; exactly one concurrent caller wins.
   */
  async claimScheduleApproval(
    approvalId: string,
    expectedDecidedAt: DateTime | null,
    expectedExpiresAt: DateTime | null,
    claimTime: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = Approval.query({ client: trx })
      .where('id', approvalId)
      .where('status', 'approved')
    if (expectedDecidedAt) {
      query.where('decidedAt', expectedDecidedAt.toJSDate())
    } else {
      query.whereNull('decidedAt')
    }
    if (expectedExpiresAt) {
      query.where('expiresAt', expectedExpiresAt.toJSDate())
    } else {
      query.whereNull('expiresAt')
    }
    const [updated] = await query.update({ decidedAt: claimTime, expiresAt: claimTime })
    return updated === 1
  }

  /**
   * K066-R4 claim release: restores the pre-claim stamps, only
   * while the row still carries this claim's stamp pair (a
   * consumed claim is never silently resurrected).
   */
  async releaseScheduleApproval(
    approvalId: string,
    claimTime: DateTime,
    decidedAt: DateTime | null,
    expiresAt: DateTime | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = Approval.query({ client: trx })
      .where('id', approvalId)
      .where('status', 'approved')
      .where('decidedAt', claimTime.toJSDate())
      .where('expiresAt', claimTime.toJSDate())
    const [updated] = await query.update({ decidedAt, expiresAt })
    return updated === 1
  }

  /** Every approval row of the owner (K047 export; payloads included). */
  listExportForUser(userId: string): Promise<Approval[]> {
    return Approval.query()
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
      .exec()
  }

  createApproval(record: NewApprovalRecord, trx?: TransactionClientContract): Promise<Approval> {
    return Approval.create(
      {
        userId: record.userId,
        taskId: record.taskId,
        taskStepId: record.taskStepId,
        standingApprovalId: record.standingApprovalId ?? null,
        actionType: record.actionType,
        payload: record.payload,
        payloadHash: record.payloadHash,
        preview: record.preview ?? null,
        targetAccount: record.targetAccount ?? null,
        recipient: record.recipient ?? null,
        amountMinor: record.amountMinor ?? null,
        currency: record.currency ?? null,
        reversible: record.reversible ?? false,
        status: record.status,
        decidedVia: record.decidedVia ?? null,
        decidedChannelIdentityId: record.decidedChannelIdentityId ?? null,
        decidedAt: record.decidedAt ?? null,
        expiresAt: record.expiresAt,
      },
      { client: trx }
    )
  }

  /** Owner-scoped read; foreign/unknown ids read as absent (IAM-12). */
  findApprovalForUser(
    userId: string,
    approvalId: string,
    trx?: TransactionClientContract
  ): Promise<Approval | null> {
    return Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', approvalId)
      .first()
  }

  /**
   * Instance-level read by id (job-internal resume reads; web paths
   * always use the owner-scoped read above).
   */
  findApprovalById(approvalId: string, trx?: TransactionClientContract): Promise<Approval | null> {
    return Approval.query({ client: trx }).where('id', approvalId).first()
  }

  /**
   * The pending-wins transition (APR-24, DAC-33): updates only while
   * the row is still in one of `from`. Resolves whether this caller
   * won the race; the loser re-reads the final status and no-ops.
   */
  async transitionApproval(
    userId: string,
    approvalId: string,
    from: readonly ApprovalStatus[],
    patch: ApprovalDecisionPatch,
    trx?: TransactionClientContract,
    options: { requireUnexpired?: boolean } = {}
  ): Promise<boolean> {
    const query = Approval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', approvalId)
      .whereIn('status', [...from])
    if (options.requireUnexpired) {
      // K040-R6: a decision after expires_at loses even before the
      // sweep flips the row — evaluated on the DB clock.
      query.whereRaw('expires_at > now()')
    }
    const [updated] = await query.update({
      status: patch.status,
      decidedVia: patch.decidedVia ?? null,
      decidedChannelIdentityId: patch.decidedChannelIdentityId ?? null,
      decidedAt: patch.decidedAt ?? null,
      updatedAt: DateTime.now(),
    })
    return updated > 0
  }

  /** Pending approvals past their expiry (the expiry sweep, TSK-18). */
  findExpiredPending(now: DateTime, limit = 500): Promise<Approval[]> {
    return Approval.query()
      .where('status', 'pending')
      .where('expiresAt', '<=', now.toJSDate())
      .orderBy('expiresAt', 'asc')
      .limit(limit)
  }

  createDeliveries(
    approvalId: string,
    records: NewApprovalDeliveryRecord[],
    trx?: TransactionClientContract
  ): Promise<ApprovalDelivery[]> {
    return Promise.all(
      records.map((record) =>
        ApprovalDelivery.create(
          {
            approvalId,
            userId: record.userId,
            channelIdentityId: record.channelIdentityId ?? null,
            externalMessageId: null,
          },
          { client: trx }
        )
      )
    )
  }

  /**
   * Locks one approval row `FOR UPDATE` and returns its status
   * (K040-R4): the execution claim runs inside the pending→executing
   * transaction, so a withdrawal committed just before serialization
   * is observed here and execution aborts. Null when absent.
   */
  async lockApprovalStatusForExecution(
    approvalId: string,
    trx: TransactionClientContract
  ): Promise<string | null> {
    const approval = await Approval.query({ client: trx })
      .where('id', approvalId)
      .forUpdate()
      .first()
    return approval?.status ?? null
  }

  /** Records the landed external message id on a delivery copy (K040-R9). */
  async updateDeliveryExternalMessageId(
    deliveryId: string,
    externalMessageId: string,
    trx: TransactionClientContract
  ): Promise<void> {
    await ApprovalDelivery.query({ client: trx })
      .where('id', deliveryId)
      .update({ externalMessageId })
  }

  /** All delivery copies of one approval (web + channels). */
  findDeliveriesForApproval(
    userId: string,
    approvalId: string,
    trx?: TransactionClientContract
  ): Promise<ApprovalDelivery[]> {
    return ApprovalDelivery.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('approvalId', approvalId)
      .orderBy('createdAt', 'asc')
  }

  createStandingApproval(
    record: NewStandingApprovalRecord,
    trx?: TransactionClientContract
  ): Promise<StandingApproval> {
    return StandingApproval.create(
      {
        userId: record.userId,
        actionType: record.actionType,
        counterparty: record.counterparty ?? null,
        amountCapMinor: record.amountCapMinor ?? null,
        currency: record.currency ?? null,
        constraints: record.constraints ?? null,
        expiresAt: record.expiresAt,
        revokedAt: null,
      },
      { client: trx }
    )
  }

  /** Non-revoked standing approvals of the owner, oldest first. */
  listStandingForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<StandingApproval[]> {
    return StandingApproval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereNull('revokedAt')
      .orderBy('createdAt', 'asc')
  }

  findStandingForUser(
    userId: string,
    standingId: string,
    trx?: TransactionClientContract
  ): Promise<StandingApproval | null> {
    return StandingApproval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', standingId)
      .first()
  }

  /**
   * Active (unrevoked, unexpired) standing approvals for one action
   * type — the match candidates checked at request time (APR-20..22).
   */
  findActiveStandingForAction(
    userId: string,
    actionType: string,
    now: DateTime,
    trx?: TransactionClientContract
  ): Promise<StandingApproval[]> {
    return StandingApproval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('actionType', actionType)
      .whereNull('revokedAt')
      .where('expiresAt', '>', now.toJSDate())
      .orderBy('createdAt', 'asc')
  }

  /**
   * Revokes one standing approval (APR-23): conditional on still
   * being active, so a double-cancel reports `false`. Owner-scoped.
   */
  async revokeStandingApproval(
    userId: string,
    standingId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await StandingApproval.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', standingId)
      .whereNull('revokedAt')
      .update({ revokedAt: DateTime.now(), updatedAt: DateTime.now() })
    return updated > 0
  }
}
