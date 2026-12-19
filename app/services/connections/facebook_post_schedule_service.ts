import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { randomUUID } from 'node:crypto'
import { FacebookClient, FacebookClientError } from '#contracts/facebook_client'
import ApprovalService from '#services/approvals/approval_service'
import ActivityService from '#services/activity/activity_service'
import ConnectionService from '#services/connections/connection_service'
import OutboxService from '#services/queue/outbox_service'
import { payloadMatchesHash } from '#services/approvals/payload_hash'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'
import type { Actor } from '#services/actor'

export const FACEBOOK_SCHEDULED_POST_JOB_NAME = 'facebook.scheduled_post'
export const FACEBOOK_SCHEDULE_ACTION_TYPE = 'facebook_schedule_post'

/**
 * The delayed-job payload — the durable Agento-side record of a
 * scheduled post (K066: no new tables; the K040 approval row plus
 * this outbox job payload carry the exact approved schedule).
 * Page tokens never appear here (T600): the connection id + page
 * id resolve fresh tokens at fire time through K062.
 */
export interface FacebookScheduledPostPayload {
  userId: string
  connectionId: string
  pageId: string
  pageRef: string | null
  body: string
  publishAt: string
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

/**
 * Fire-time approval match (K066, SCH-05 pattern): the approval
 * must be `approved`, internally hash-consistent, and its payload
 * must name the exact body + publish time + page the job carries
 * (page by id when the payload has one, else by the raw ref the
 * approver saw). Any tampering on either side — job payload or
 * approval payload — breaks the match and nothing publishes.
 */
function approvalMatchesJob(
  payload: unknown,
  payloadHash: Buffer | string,
  job: FacebookScheduledPostPayload
): boolean {
  if (!payloadMatchesHash(payload, payloadHash) || !isPlainRecord(payload)) {
    return false
  }
  if (payload.body !== job.body || payload.publishAt !== job.publishAt) {
    return false
  }
  if (typeof payload.connectionId === 'string' && payload.connectionId !== job.connectionId) {
    return false
  }
  if (typeof payload.pageId === 'string') {
    return payload.pageId === job.pageId
  }
  return payload.pageRef === job.pageRef
}

/**
 * Agento-side scheduled Facebook posts (K066, INT-32/SCH-05):
 * `facebook_schedule_post` is sensitive at schedule time — the
 * K040 approval covers the exact {page, body, publishAt} — and
 * execution enqueues a delayed outbox job instead of publishing.
 * At fire time the job re-verifies the approval (approved +
 * hash-consistent + exact-field match), re-resolves the K062
 * publish permission and a fresh page token, and only then
 * publishes. Graph-native `scheduled_publish_time` was rejected:
 * Meta would own the timer and no local fire-time refusal
 * (tampered/expired approval) could ever run — the AC requires
 * one. No new tables: the approval row + delayed job payload are
 * the record (task spec: database changes none).
 */
@inject()
export default class FacebookPostScheduleService {
  constructor(
    private connections: ConnectionService,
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
    const payload: FacebookScheduledPostPayload = {
      userId: actor.userId,
      connectionId: input.connectionId,
      pageId: input.pageId,
      pageRef: input.pageRef,
      body: input.body,
      publishAt: input.publishAt,
    }
    const jobId = await db.transaction(async (trx) => {
      const enqueued = await this.outbox.add(
        actor.userId,
        FACEBOOK_SCHEDULED_POST_JOB_NAME,
        payload,
        trx,
        {
          delay: Math.max(0, publishAtMs - Date.now()),
          jobId: `facebook-scheduled-post-${randomUUID()}`,
        }
      )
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
      return enqueued
    })
    return { jobId }
  }

  /**
   * Fire-time publisher (job handler entry): re-verifies the
   * approval before publishing. Returns 'published' | 'refused';
   * refusals never throw past the activity line (a tampered or
   * expired approval is a terminal outcome, not a retry).
   */
  async fire(payload: FacebookScheduledPostPayload): Promise<'published' | 'refused'> {
    const actor: Actor = { userId: payload.userId, via: 'job' }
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
                connectionId: payload.connectionId,
                pageId: payload.pageId,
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

    const approvals = await this.approvals.listApprovedByActionForUser(
      payload.userId,
      FACEBOOK_SCHEDULE_ACTION_TYPE
    )
    const approved = approvals.find((approval) =>
      approvalMatchesJob(approval.payload, approval.payloadHash, payload)
    )
    if (!approved) {
      await record('failed', 'approval_refused')
      return 'refused'
    }

    let publishedId: string
    try {
      const accessToken = await this.connections.getUsableAccessToken(
        actor,
        payload.connectionId,
        'publish'
      )
      const published = await this.facebook.publishPost({
        auth: { accessToken },
        pageId: payload.pageId,
        body: payload.body,
      })
      publishedId = published.id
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
    await record('success', undefined, publishedId)
    return 'published'
  }
}
