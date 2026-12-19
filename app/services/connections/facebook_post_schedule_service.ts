import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { randomUUID } from 'node:crypto'
import { FacebookClient, FacebookClientError } from '#contracts/facebook_client'
import ApprovalService from '#services/approvals/approval_service'
import ActivityService from '#services/activity/activity_service'
import ConnectionService from '#services/connections/connection_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import OutboxService from '#services/queue/outbox_service'
import { payloadMatchesHash } from '#services/approvals/payload_hash'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'
import type { Actor } from '#services/actor'

/** Structural slice of an approval row (ARC-31: no cross-module model import). */
interface ScheduleApproval {
  id: string
  userId: string
  status: string
  payload: unknown
  payloadHash: Buffer
  decidedAt: DateTime | null
  expiresAt: DateTime | null
}

export const FACEBOOK_SCHEDULED_POST_JOB_NAME = 'facebook.scheduled_post'
export const FACEBOOK_SCHEDULE_RECONCILE_JOB_NAME = 'facebook.schedule_reconcile'
export const FACEBOOK_SCHEDULE_ACTION_TYPE = 'facebook_schedule_post'

/**
 * The delayed-job payload — the durable Agento-side record of a
 * scheduled post (K066: no new tables; the K040 approval row plus
 * this outbox job payload carry the exact approved schedule).
 * Page tokens never appear here (T600): the connection id + page
 * id resolve fresh tokens at fire time through K062.
 *
 * `approvalId`/stamp fields are the R3 claim coordinates captured
 * at schedule time (null when no matching approval was found at
 * schedule execution — fire then discovers by exact fields and
 * claims on the row's current stamps). `pageRef` stores the RAW
 * reference the approver saw (pageId string or name), normalized
 * undefined→null on both sides (K066-R1).
 */
export interface FacebookScheduledPostPayload {
  userId: string
  connectionId: string
  pageId: string
  pageRef: string | null
  body: string
  publishAt: string
  approvalId?: string | null
  approvalDecidedAt?: string | null
  approvalExpiresAt?: string | null
}

export interface ScheduleFacebookPostInput {
  connectionId: string
  pageId: string
  pageRef: string | null
  body: string
  publishAt: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

interface PageBinding {
  pageId: string | null
  pageRef: string | null
}

/** Normalized page binding from an approval payload (undefined → null, K066-R1). */
function bindingOf(payload: Record<string, unknown>): PageBinding {
  return { pageId: stringOrNull(payload.pageId), pageRef: stringOrNull(payload.pageRef) }
}

/**
 * Exact-field match between an approval payload and the job (the
 * approval must also be hash-consistent and user-bound — checked
 * by the caller): body + publishAt always; connectionId when the
 * payload carries one (K066-R2).
 */
function fieldsMatch(payload: Record<string, unknown>, job: FacebookScheduledPostPayload): boolean {
  if (payload.body !== job.body || payload.publishAt !== job.publishAt) {
    return false
  }
  const connectionId = stringOrNull(payload.connectionId)
  return connectionId === null || connectionId === job.connectionId
}

function approvalMatchesJob(
  approval: ScheduleApproval,
  job: FacebookScheduledPostPayload
): Record<string, unknown> | null {
  if (approval.userId !== job.userId) {
    return null
  }
  if (!payloadMatchesHash(approval.payload, approval.payloadHash)) {
    return null
  }
  if (!isPlainRecord(approval.payload) || !fieldsMatch(approval.payload, job)) {
    return null
  }
  return approval.payload
}

/**
 * K066-R3 consumed marker: a claimed approval carries
 * decided_at == expires_at == claim instant (see
 * ApprovalRepository.claimScheduleApproval).
 */
function isClaimed(approval: ScheduleApproval): boolean {
  return Boolean(
    approval.decidedAt && approval.expiresAt && approval.decidedAt.equals(approval.expiresAt)
  )
}

function resolveRef(
  pages: Array<{ id: string; name: string }>,
  pageRef: string
): { id: string; name: string } | null {
  const byId = pages.find((page) => page.id === pageRef)
  if (byId) {
    return byId
  }
  const needle = pageRef.trim().toLowerCase()
  return pages.find((page) => page.name.trim().toLowerCase() === needle) ?? null
}

/**
 * Agento-side scheduled Facebook posts (K066, INT-32/SCH-05):
 * `facebook_schedule_post` is sensitive at schedule time — the
 * K040 approval covers the exact {page, body, publishAt} — and
 * execution enqueues a delayed outbox job instead of publishing.
 * At fire time the job re-verifies the approval (approved +
 * hash-consistent + exact-field match, user-bound), re-asserts
 * the K062 publish gate and instance enablement, claims the
 * approval (R3 consumed stamp — duplicate deliveries lose), and
 * only then publishes. Graph-native `scheduled_publish_time` was
 * rejected: Meta would own the timer and no local fire-time
 * refusal (tampered/expired approval) could ever run. No new
 * tables: the approval row + delayed job payload are the record.
 *
 * Cancel paths (K066-R5): withdrawing the approval (status →
 * `withdrawn`), disconnecting/stopping the connection (K062 gate
 * refuses at fire), instance-disabling the connector (enablement
 * check at fire), or the K040 expiry sweep for still-pending
 * approvals — every path lands before any publish.
 *
 * Claim/release discipline (K066-R3/R4): the claim (consumed
 * stamp pair) is taken BEFORE publishing. It is released ONLY on
 * pre-accept retryable failures (rate limit / 5xx — Graph
 * responded and refused, so a job retry cannot double-publish).
 * Indeterminate failures (response lost mid-POST) and terminal
 * Graph errors keep the claim consumed: no retry, no second
 * publish — the outcome is recorded `failed/outcome_unknown` (or
 * the Graph code) for the owner to reconcile manually.
 */
@inject()
export default class FacebookPostScheduleService {
  constructor(
    private connections: ConnectionService,
    private credentials: ConnectorCredentialsService,
    private facebook: FacebookClient,
    private outbox: OutboxService,
    private approvals: ApprovalService,
    private activity: ActivityService
  ) {}

  /** Enqueues the delayed fire job for an approved schedule. */
  async schedule(actor: Actor, input: ScheduleFacebookPostInput): Promise<{ jobId: string }> {
    const publishAtMs = Date.parse(input.publishAt)
    if (!Number.isFinite(publishAtMs) || publishAtMs <= Date.now()) {
      throw new InvalidConnectionRequestException('invalid_publish_time')
    }
    const job: FacebookScheduledPostPayload = {
      userId: actor.userId,
      connectionId: input.connectionId,
      pageId: input.pageId,
      pageRef: input.pageRef,
      body: input.body,
      publishAt: input.publishAt,
      approvalId: null,
      approvalDecidedAt: null,
      approvalExpiresAt: null,
    }
    // K066-R3: stamp the approved approval (id + decided/expires
    // stamps) discovered by exact fields, so the job id is
    // deterministic per approval and fire claims on known stamps.
    const candidates = await this.approvals.listApprovedByActionForUser(
      actor.userId,
      FACEBOOK_SCHEDULE_ACTION_TYPE
    )
    const discovered = candidates.find((approval) => approvalMatchesJob(approval, job) !== null)
    if (discovered) {
      job.approvalId = discovered.id
      job.approvalDecidedAt = discovered.decidedAt?.toISO() ?? null
      job.approvalExpiresAt = discovered.expiresAt?.toISO() ?? null
    }
    const jobId = discovered
      ? `facebook:scheduled:${discovered.id}`
      : `facebook:scheduled-post-${randomUUID()}`
    await db.transaction(async (trx) => {
      await this.outbox.add(actor.userId, FACEBOOK_SCHEDULED_POST_JOB_NAME, job, trx, {
        delay: Math.max(0, publishAtMs - Date.now()),
        jobId,
      })
      await this.activity.append(
        actor,
        {
          action: 'facebook.schedule_post',
          service: 'facebook',
          decisionSource: 'user',
          result: 'success',
          params: {
            tool: 'facebook_schedule_post',
            permission: 'publish',
            connectionId: input.connectionId,
            pageId: input.pageId,
            publishAt: input.publishAt,
          },
        },
        trx
      )
    })
    // The deterministic BullMQ job id (facebook:scheduled:<approvalId>
    // when the approval was discovered) — the outbox row id is an
    // internal detail.
    return { jobId }
  }

  /**
   * Fire-time publisher (job handler entry). Returns 'published' |
   * 'refused'; retryable pre-accept Graph failures THROW after
   * releasing the claim so the queue retries the job (bounded
   * attempts) — every other outcome is terminal and recorded.
   */
  async fire(job: FacebookScheduledPostPayload): Promise<'published' | 'refused'> {
    const actor: Actor = { userId: job.userId, via: 'job' }
    const record = async (result: 'success' | 'failed', outcome?: string, postId?: string) => {
      try {
        await db.transaction(async (trx) => {
          await this.activity.append(
            actor,
            {
              action: 'facebook.schedule_post',
              service: 'facebook',
              decisionSource: 'automatic',
              result,
              params: {
                tool: 'facebook_schedule_post',
                permission: 'publish',
                connectionId: job.connectionId,
                pageId: job.pageId,
                ...(postId ? { postId } : {}),
                ...(outcome ? { outcome } : {}),
              },
            },
            trx
          )
        })
      } catch {
        // Activity is best-effort: never mask the fire outcome.
      }
    }

    // K066-R5: instance enablement is re-checked at fire time.
    let enabled = false
    try {
      enabled = await this.credentials.isEnabled('facebook')
    } catch {
      enabled = false
    }
    if (!enabled) {
      await record('failed', 'connector_disabled')
      return 'refused'
    }

    const candidates: ScheduleApproval[] = await this.approvals.listApprovedByActionForUser(
      job.userId,
      FACEBOOK_SCHEDULE_ACTION_TYPE
    )
    const matching = candidates
      .map((approval) => ({ approval, payload: approvalMatchesJob(approval, job) }))
      .filter(
        (entry): entry is { approval: ScheduleApproval; payload: Record<string, unknown> } =>
          entry.payload !== null
      )
    const stampedId = stringOrNull(job.approvalId)
    const approval = (
      stampedId ? matching.find((entry) => entry.approval.id === stampedId) : matching[0]
    )?.approval
    const payloadRecord = approval
      ? (matching.find((entry) => entry.approval.id === approval.id)?.payload ?? null)
      : null
    if (!approval || !payloadRecord) {
      await record('failed', 'approval_refused')
      return 'refused'
    }
    // K066-R3: an already-claimed approval (consumed stamp pair)
    // refuses even when this delivery carries no stamped
    // coordinates — redelivery can never re-claim by re-reading
    // the row's current stamps.
    if (isClaimed(approval)) {
      await record('failed', 'already_claimed')
      return 'refused'
    }

    let accessToken: string
    try {
      accessToken = await this.connections.getUsableAccessToken(actor, job.connectionId, 'publish')
    } catch (error) {
      const outcome =
        error instanceof ConnectorGateException
          ? error.gateCode
          : error instanceof FacebookClientError
            ? error.code
            : 'error'
      await record('failed', outcome)
      return 'refused'
    }

    let pages: Array<{ id: string; name: string }>
    try {
      pages = await this.facebook.listPages({ auth: { accessToken } })
    } catch (error) {
      if (error instanceof FacebookClientError && error.retryable) {
        throw error
      }
      await record('failed', error instanceof FacebookClientError ? error.code : 'error')
      return 'refused'
    }

    // K066-R1/R2: the publish target is derived FROM THE APPROVAL.
    const binding = bindingOf(payloadRecord)
    let targetPageId: string
    if (binding.pageId) {
      if (binding.pageId !== job.pageId) {
        await record('failed', 'page_mismatch')
        return 'refused'
      }
      targetPageId = job.pageId
    } else if (binding.pageRef) {
      // Ref-only approval: resolve the ref the approver saw, now.
      // A renamed/missing Page resolves elsewhere or nowhere —
      // refuse (safe direction) instead of publishing by stale id.
      const resolved = resolveRef(pages, binding.pageRef)
      if (!resolved || resolved.id !== job.pageId) {
        await record('failed', 'page_mismatch')
        return 'refused'
      }
      targetPageId = job.pageId
    } else {
      // No-reference approval: bind only when the job's page is
      // still the connection's sole resolvable Page.
      if (pages.length !== 1 || pages[0].id !== job.pageId) {
        await record('failed', 'ambiguous_page')
        return 'refused'
      }
      targetPageId = job.pageId
    }

    // K066-R3: claim BEFORE publishing (conditional consumed stamp).
    const expectedDecidedAt =
      stampedId === approval.id && stringOrNull(job.approvalDecidedAt)
        ? DateTime.fromISO(job.approvalDecidedAt as string)
        : approval.decidedAt
    const expectedExpiresAt =
      stampedId === approval.id && stringOrNull(job.approvalExpiresAt)
        ? DateTime.fromISO(job.approvalExpiresAt as string)
        : approval.expiresAt
    const claimTime = DateTime.now()
    const claimed = await this.approvals.claimScheduleApproval(
      approval.id,
      expectedDecidedAt ? expectedDecidedAt : null,
      expectedExpiresAt ? expectedExpiresAt : null,
      claimTime
    )
    if (!claimed) {
      await record('failed', 'already_claimed')
      return 'refused'
    }

    try {
      const published = await this.facebook.publishPost({
        auth: { accessToken },
        pageId: targetPageId,
        body: job.body,
      })
      await record('success', undefined, published.id)
      return 'published'
    } catch (error) {
      if (error instanceof FacebookClientError && error.indeterminate) {
        // Response lost mid-POST: Graph may hold the post. The
        // claim stays consumed — never publish twice blindly.
        await record('failed', 'outcome_unknown')
        return 'refused'
      }
      if (error instanceof FacebookClientError && error.retryable) {
        // Pre-accept refusal (rate limit / 5xx): release the claim
        // and let the queue retry the job.
        await this.approvals.releaseScheduleApproval(
          approval.id,
          claimTime,
          expectedDecidedAt ? expectedDecidedAt : null,
          expectedExpiresAt ? expectedExpiresAt : null
        )
        await record('failed', error.code)
        throw error
      }
      if (error instanceof FacebookClientError) {
        // Terminal Graph refusal (e.g. permission): keep the claim
        // consumed so no retry/reconciler can publish it later.
        await record('failed', error.code)
        return 'refused'
      }
      await this.approvals.releaseScheduleApproval(
        approval.id,
        claimTime,
        expectedDecidedAt ? expectedDecidedAt : null,
        expectedExpiresAt ? expectedExpiresAt : null
      )
      await record('failed', 'error')
      throw error
    }
  }

  /**
   * K066-R6 reconciler sweep (minutely, monitor-reconcile pattern):
   * approved schedule approvals whose publishAt is due/near and
   * whose deterministic job is absent from the queue (Redis loss)
   * are re-enqueued from the approval payload. Claimed approvals
   * (consumed stamp pair) are skipped. Fire re-verifies
   * everything, so reconstruction only needs ids + exact fields.
   */
  async reconcileSchedules(): Promise<number> {
    const queue = await app.container.make('queue')
    const definition = queue.getDefinition(FACEBOOK_SCHEDULED_POST_JOB_NAME)
    const now = DateTime.now()
    const approvals = await this.approvals.listApprovedByAction(FACEBOOK_SCHEDULE_ACTION_TYPE)
    let enqueued = 0
    for (const approval of approvals) {
      if (isClaimed(approval) || !isPlainRecord(approval.payload)) {
        continue
      }
      if (!payloadMatchesHash(approval.payload, approval.payloadHash)) {
        continue
      }
      const body = stringOrNull(approval.payload.body)
      const publishAt = stringOrNull(approval.payload.publishAt)
      if (!body || !publishAt) {
        continue
      }
      const publishAtMs = Date.parse(publishAt)
      if (
        !Number.isFinite(publishAtMs) ||
        publishAtMs > now.toMillis() + 5 * 60 * 1000 ||
        publishAtMs < now.toMillis() - 24 * 60 * 60 * 1000
      ) {
        continue
      }
      const actor: Actor = { userId: approval.userId, via: 'job' }
      const connectionId = await this.connectionIdForApproval(actor, approval)
      if (!connectionId) {
        continue
      }
      let pageId: string | null
      try {
        const accessToken = await this.connections.getUsableAccessToken(
          actor,
          connectionId,
          'publish'
        )
        const pages = await this.facebook.listPages({ auth: { accessToken } })
        pageId = this.resolveApprovalPage(approval.payload, pages)
      } catch {
        continue
      }
      if (!pageId) {
        continue
      }
      const binding = bindingOf(approval.payload)
      const job: FacebookScheduledPostPayload = {
        userId: approval.userId,
        connectionId,
        pageId,
        pageRef: binding.pageRef ?? binding.pageId,
        body,
        publishAt,
        approvalId: approval.id,
        approvalDecidedAt: approval.decidedAt?.toISO() ?? null,
        approvalExpiresAt: approval.expiresAt?.toISO() ?? null,
      }
      const jobId = `facebook:scheduled:${approval.id}`
      try {
        const state = await queue.getJobState(FACEBOOK_SCHEDULED_POST_JOB_NAME, jobId)
        if (state !== undefined && state !== 'completed' && state !== 'failed') {
          continue
        }
        if (state !== undefined) {
          await queue.removeJob(FACEBOOK_SCHEDULED_POST_JOB_NAME, jobId).catch(() => false)
        }
        await queue.enqueue(FACEBOOK_SCHEDULED_POST_JOB_NAME, job, {
          jobId,
          version: definition?.version,
          delay: Math.max(0, publishAtMs - Date.now()),
        })
        enqueued++
      } catch {
        // Best-effort sweep: the next minute retries.
      }
    }
    return enqueued
  }

  private resolveApprovalPage(
    payload: Record<string, unknown>,
    pages: Array<{ id: string; name: string }>
  ): string | null {
    const binding = bindingOf(payload)
    if (binding.pageId) {
      return pages.some((page) => page.id === binding.pageId) ? binding.pageId : null
    }
    if (binding.pageRef) {
      return resolveRef(pages, binding.pageRef)?.id ?? null
    }
    return pages.length === 1 ? pages[0].id : null
  }

  private async connectionIdForApproval(
    actor: Actor,
    approval: ScheduleApproval
  ): Promise<string | null> {
    const fromPayload = isPlainRecord(approval.payload)
      ? stringOrNull(approval.payload.connectionId)
      : null
    if (fromPayload) {
      return fromPayload
    }
    const summaries = await this.connections.listConnections(actor)
    const active = summaries.filter(
      (summary) =>
        summary.connection.connector === 'facebook' && summary.connection.status === 'active'
    )
    return active.length === 1 ? active[0].connection.id : null
  }
}
