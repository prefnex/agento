import type { ApprovalPreview } from '#contracts/approval_preview'
import { previewToolCall } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import type Approval from '#models/approval'
import type StandingApproval from '#models/standing_approval'
import ApprovalRepository from '#repositories/approvals/approval_repository'
import { withEdits } from '#services/approvals/approval_details'
import ActivityService from '#services/activity/activity_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import OutboxService from '#services/queue/outbox_service'
import UserRecipientService from '#services/account/user_recipient_service'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import type { Actor } from '#services/actor'
import ScreenControlActiveException from '#exceptions/approvals/screen_control_active_exception'
import ActiveScreenControlService from '#services/screen_control/active_screen_control_service'
import ApprovalNotFoundException from '#exceptions/approvals/approval_not_found_exception'
import PasswordSharingRefusedException from '#exceptions/approvals/password_sharing_refused_exception'
import InvalidApprovalDecisionException from '#exceptions/approvals/invalid_approval_decision_exception'
import StandingApprovalValidationException from '#exceptions/approvals/standing_approval_validation_exception'
import { canonicalPayloadHash, payloadMatchesHash } from '#services/approvals/payload_hash'
import { ApprovalDispatchGuard } from '#contracts/approval_dispatch_guard'

/**
 * The assistant resume job name (enqueued by name through the outbox;
 * the definition itself lives in `app/jobs/conversations/` and is
 * registered in `start/queue.ts`). Kept as a string so this service
 * never imports the job module (no import cycle with the run loop).
 */
export const ASSISTANT_RESUME_JOB_NAME = 'assistant.turn.resume'
export const APPROVAL_EXPIRY_JOB_NAME = 'approval.expire_pending'
/**
 * K053 background-task dispatch job name (enqueued by name through
 * the outbox for planner tasks; the definition lives in
 * `app/jobs/tasks/`). Kept as a string for the same cycle reason as
 * the resume job above.
 */
export const TASK_DISPATCH_JOB_NAME = 'task.dispatch'

/**
 * Deterministic BullMQ job id for one task's dispatch wake-up
 * (K053-R1): the 3-part colon form BullMQ's job-id rules accept
 * (`task:dispatch:<uuid>`), so the sweeper can ask the queue for
 * live state by id.
 */
export function taskDispatchJobId(taskId: string): string {
  return `task:dispatch:${taskId}`
}

/** Unanswered approvals expire after 24h (TSK-11, database.md §6). */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000
/** Standing pre-approvals expire after 30 days by default (APR-21/22). */
export const STANDING_APPROVAL_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Action types that can never be approved, pre-approved, or executed
 * (APR-06, P009): sharing a password or secret with a third party.
 */
export const REFUSED_APPROVAL_ACTION_TYPES: Record<string, true> = {
  share_password: true,
  share_secret: true,
  share_credentials: true,
  password_share: true,
  secret_share: true,
  password_sharing: true,
  secret_sharing: true,
}

/**
 * Action types that can never carry a standing pre-approval
 * (APR-08 financial/legal commitments, APR-09 external settings
 * changes): every occurrence needs its own explicit approval.
 */
export const NON_PREAPPROVABLE_ACTION_TYPES: Record<string, true> = {
  // K056/SCH-05: every scheduled third-party send is approved
  // exactly, at schedule time — never pre-approved as a series.
  scheduled_message: true,
  financial_commitment: true,
  legal_commitment: true,
  subscription: true,
  external_settings_change: true,
  external_settings: true,
  account_settings_change: true,
  settings_change: true,
  // SCN-10: every screen control session is approved on its own.
  control_computer: true,
  // WRK-02: and every work session.
  work_on_computer: true,
  // SCN-20: and every sensitive step inside one.
  screen_control_step: true,
}

export function isRefusedApprovalActionType(actionType: string): boolean {
  return REFUSED_APPROVAL_ACTION_TYPES[actionType.trim().toLowerCase()] === true
}

/**
 * Canonical action-type form (K040-R8): trimmed + lowercased once at
 * the service boundary; stored rows, standing-match queries, and the
 * payment check all use it, so `Payment` and `payment` are one type.
 *
 * K040-Q1: this is only normalization of the interim string lists
 * above — the canonical action-type taxonomy (tool-definition
 * classification) lands with the R38 tools, which will assign each
 * tool its action type from one registry instead of free strings.
 */
export function normalizeActionType(actionType: string): string {
  return actionType.trim().toLowerCase()
}

/** Deterministic outbound delivery key for one approval copy (idempotent sends). */
export function approvalDeliveryKey(approvalId: string, channelIdentityId: string): string {
  return `approval:${approvalId}:${channelIdentityId}`
}

export interface ApprovalDisplay {
  /** Localization key suffix under `common.assistant.approvals.actions.…`; defaults to the action type. */
  whatKey?: string
  whatParams?: Record<string, string>
  /** The account the action runs on (APR-13 "where"). */
  where?: string | null
  /** The counterparty the action targets (APR-13 "to whom"). */
  to?: string | null
  amountMinor?: number | null
  currency?: string | null
  reversible?: boolean
  /** K064-R9: calendar event title for the approval card. */
  summary?: string | null
  /** K064-R9: calendar event start (ISO) for the approval card. */
  start?: string | null
  /** K064-R9: attendee emails involved (INT-31 approval context). */
  attendees?: string[]
  /** What the service says it is about (K136). */
  preview?: ApprovalPreview | null
}

export interface RequestApprovalInput {
  taskId: string
  stepId: string
  actionType: string
  display: ApprovalDisplay
  /** The exact payload version shown to the owner and hashed (APR-15). */
  payload: Record<string, unknown>
  /** Restrict channel copies to these identity ids; default: all approval-enabled ones (OVR-14). */
  channels?: readonly string[]
  /** Skip the standing-approval check (hash-mismatch re-requests must ask, APR-15). */
  bypassStanding?: boolean
}

export type RequestApprovalOutcome = 'approved' | 'pending'

export interface RequestApprovalResult {
  outcome: RequestApprovalOutcome
  approvalId: string
  approval: Approval
}

export type ApprovalDecision = 'approve' | 'reject' | 'edit'

export interface DecideOptions {
  via: 'dashboard' | 'channel'
  channelIdentityId?: string | null
  editedPayload?: Record<string, unknown>
  /** Only the texts that changed, over the version shown. */
  edits?: Record<string, string>
  editedDisplay?: ApprovalDisplay
}

export interface DecideResult {
  outcome: 'decided' | 'already_decided' | 'already_expired'
  status: string
  approvalId: string
  newApprovalId?: string
}

export type ChannelCallbackResult =
  | { outcome: 'ignored'; text: string }
  | { outcome: 'decided' | 'already_decided'; status: string; approvalId: string; text: string }

/**
 * `approval:approve:<uuid>` / `approval:reject:<uuid>` — the channel
 * callback payload (≤64 bytes: 18-char prefix + 36-char uuid). Edit
 * is deliberately web-only (K040): channels render no Edit button.
 */
export function parseApprovalCallbackData(
  callbackData: string | undefined | null
): { decision: 'approve' | 'reject'; approvalId: string } | null {
  if (!callbackData) {
    return null
  }
  const match = /^approval:(approve|reject):([0-9a-fA-F-]{36})$/.exec(callbackData.trim())
  if (!match) {
    return null
  }
  return { decision: match[1] as 'approve' | 'reject', approvalId: match[2] }
}

export interface CreateStandingApprovalInput {
  actionType: string
  counterparty?: string | null
  amountCapMinor?: number | null
  currency?: string | null
  /**
   * Window constraints (APR-21): `weekdays` ISO numbers (1=Mon..7=Sun),
   * `hoursStart`/`hoursEnd` local "HH:MM" (start inclusive, end
   * exclusive; an end ≤ start wraps past midnight), `timezone` IANA
   * (defaults to the user's timezone).
   */
  constraints?: StandingConstraints | null
  expiresAt?: DateTime | null
  expiresInDays?: number | null
}

export interface StandingConstraints {
  weekdays?: number[]
  hoursStart?: string
  hoursEnd?: string
  timezone?: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const HOURS_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function validateConstraints(constraints: StandingConstraints): void {
  if (constraints.weekdays !== undefined) {
    const valid =
      Array.isArray(constraints.weekdays) &&
      constraints.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)
    if (!valid) {
      throw new StandingApprovalValidationException('invalid_constraints')
    }
  }
  for (const value of [constraints.hoursStart, constraints.hoursEnd]) {
    if (value !== undefined && !HOURS_PATTERN.test(value)) {
      throw new StandingApprovalValidationException('invalid_constraints')
    }
  }
  if (constraints.timezone !== undefined) {
    try {
      Intl.DateTimeFormat('en', { timeZone: constraints.timezone })
    } catch {
      throw new StandingApprovalValidationException('invalid_constraints')
    }
  }
}

function minutesOfDay(hours: string): number {
  const [h, m] = hours.split(':').map(Number)
  return h * 60 + m
}

/**
 * The approval layer (K040, P017 — the product's highest rule): no
 * sensitive or irreversible action executes without the owner's
 * explicit decision on the exact payload version shown.
 *
 * `requestApproval` is the gate K039's parked sensitive steps call:
 * standing pre-approvals match first (APR-20..23 — a match stamps the
 * approval `approved` with `standing_approval_id` and queues the
 * post-action notice instead of asking); otherwise a `pending` row
 * plus one delivery per destination (web always + each
 * approvals-enabled channel identity, OVR-14) is created and rendered
 * as a web card stub (`{type:'approval', id}`, K042 displays) and
 * channel button messages. The caller parks only on `pending`; an
 * auto-approved standing match executes in-turn.
 *
 * `decide` is the ONLY decision transition: a conditional
 * `pending→decided` update (DAC-33) so the first answer wins across
 * copies (APR-24); the loser re-reads the final status and no-ops.
 * Winning decisions close sibling channel copies (edit removing the
 * buttons, decided source noted), log keyed activity (ids/action
 * type only), and enqueue the resume job that continues the parked
 * task. Edit mints a NEW approval for the edited version (APR-14)
 * and only then replaces the step's input. Channel edit is not
 * supported: channels render Approve/Reject only.
 */
@inject()
export default class ApprovalService extends ApprovalDispatchGuard {
  constructor(
    private approvals: ApprovalRepository,
    private activity: ActivityService,
    private conversations: ConversationService,
    private outbound: OutboundDeliveryService,
    private outbox: OutboxService,
    private recipients: UserRecipientService,
    private store: OutboundStateStore,
    private screenControl: ActiveScreenControlService,
    private tools: AssistantToolRegistry
  ) {
    super()
  }

  private nowFn: () => number = () => Date.now()

  /** Test seam (OutboundDeliveryService precedent): fake clock, returns a restore fn. */
  setClockForTesting(nowFn: () => number): () => void {
    const previous = this.nowFn
    this.nowFn = nowFn
    return () => {
      this.nowFn = previous
    }
  }

  private now(): DateTime {
    return DateTime.fromJSDate(new Date(this.nowFn()))
  }

  async requestApproval(actor: Actor, input: RequestApprovalInput): Promise<RequestApprovalResult> {
    const actionType = normalizeActionType(input.actionType)
    if (isRefusedApprovalActionType(actionType)) {
      throw new PasswordSharingRefusedException()
    }
    const { userId } = actor
    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? 'en'
    const timezone = recipient?.timezone ?? 'UTC'
    const now = this.now()
    const hash = canonicalPayloadHash(input.payload)
    const allIdentities = await this.outbound.listOutboundIdentitiesForUser(userId)
    const identities = allIdentities.filter(
      (identity) =>
        identity.approvalsEnabled &&
        (input.channels === undefined || input.channels.includes(identity.id))
    )
    const task = await this.conversations.findTaskForUser(userId, input.taskId)

    const standing = input.bypassStanding
      ? null
      : await this.findStandingMatch(userId, { ...input, actionType }, now, timezone)

    // Read before the transaction, and only for a question somebody will see.
    const preview = standing
      ? null
      : await this.previewOf(userId, { ...input, actionType, conversationId: task?.conversationId })

    const result = await db.transaction(async (trx) => {
      if (standing) {
        const approval = await this.approvals.createApproval(
          {
            userId,
            taskId: input.taskId,
            taskStepId: input.stepId,
            standingApprovalId: standing.id,
            actionType,
            payload: input.payload,
            payloadHash: hash,
            targetAccount: input.display.where ?? null,
            recipient: input.display.to ?? null,
            amountMinor:
              input.display.amountMinor !== null && input.display.amountMinor !== undefined
                ? String(input.display.amountMinor)
                : null,
            currency: input.display.currency ?? null,
            reversible: input.display.reversible ?? false,
            status: 'approved',
            decidedVia: null,
            decidedAt: now,
            expiresAt: now.plus({ milliseconds: APPROVAL_TTL_MS }),
          },
          trx
        )
        await this.activity.append(
          actor,
          {
            action: 'approval.approved',
            decisionSource: 'standing',
            result: 'success',
            params: { approvalId: approval.id, actionType, via: 'standing' },
            approvalId: approval.id,
            taskId: input.taskId,
          },
          trx
        )
        // K040-R5: the APR-23 post-action notice is queued by the
        // caller AFTER successful execution (`notifyStandingExecuted`),
        // never here at request time.
        return { outcome: 'approved' as const, approvalId: approval.id, approval }
      }

      const approval = await this.approvals.createApproval(
        {
          userId,
          taskId: input.taskId,
          taskStepId: input.stepId,
          standingApprovalId: null,
          actionType,
          payload: input.payload,
          payloadHash: hash,
          preview,
          targetAccount: input.display.where ?? null,
          recipient: input.display.to ?? null,
          amountMinor:
            input.display.amountMinor !== null && input.display.amountMinor !== undefined
              ? String(input.display.amountMinor)
              : null,
          currency: input.display.currency ?? null,
          reversible: input.display.reversible ?? false,
          status: 'pending',
          expiresAt: now.plus({ milliseconds: APPROVAL_TTL_MS }),
        },
        trx
      )
      const deliveries = await this.approvals.createDeliveries(
        approval.id,
        [
          { userId, channelIdentityId: null },
          ...identities.map((identity) => ({ userId, channelIdentityId: identity.id })),
        ],
        trx
      )
      const text = this.approvalText(locale, {
        actionType,
        display: this.withPreview(input.display, input.payload, preview),
      })
      // The model reads the chat's history, so what the service said stays out of it:
      // somebody else may have written that name. The card shows it from the approval.
      const historyText = this.approvalText(locale, { actionType, display: input.display })
      if (task) {
        await this.conversations.appendMessage(
          actor,
          {
            conversationId: task.conversationId,
            role: 'assistant',
            inputType: 'text',
            content: historyText,
            card: { type: 'approval', id: approval.id },
          },
          trx
        )
      }
      for (const identity of identities) {
        await this.outbound.send(identity, text, {
          kind: 'reply',
          buttons: this.channelButtons(locale, approval.id),
          deliveryKey: approvalDeliveryKey(approval.id, identity.id),
          approvalId: approval.id,
          deliveryId: deliveries.find((d) => d.channelIdentityId === identity.id)?.id,
          trx,
        })
      }
      return { outcome: 'pending' as const, approvalId: approval.id, approval }
    })

    return result
  }

  /**
   * APR-23 post-action notice (K040-R5): called by the run service
   * only AFTER a standing-approved step executed successfully —
   * failure paths queue nothing. No-op for approvals that were not
   * covered by a standing pre-approval.
   */
  async notifyStandingExecuted(actor: Actor, approvalId: string): Promise<void> {
    const approval = await this.approvals.findApprovalForUser(actor.userId, approvalId)
    if (!approval?.standingApprovalId) {
      return
    }
    const recipient = await this.recipients.findRecipientById(actor.userId)
    const locale = recipient?.locale ?? 'en'
    const task = await this.conversations.findTaskForUser(actor.userId, approval.taskId)
    const allIdentities = await this.outbound.listOutboundIdentitiesForUser(actor.userId)
    const identities = allIdentities.filter((identity) => identity.approvalsEnabled)
    const notice = this.t(locale, 'standingNotice', {
      what: this.whatText(locale, approval.actionType, this.displayFromApproval(approval)),
    })
    await db.transaction(async (trx) => {
      if (task) {
        await this.conversations.appendMessage(
          actor,
          {
            conversationId: task.conversationId,
            role: 'assistant',
            inputType: 'text',
            content: notice,
            card: { type: 'approval', id: approval.id },
          },
          trx
        )
      }
      for (const identity of identities) {
        await this.outbound.send(identity, notice, { kind: 'notification', trx })
      }
    })
  }

  /**
   * Execution claim (K040-R4): locks the approval row `FOR UPDATE`
   * inside the caller's pending→executing transaction and returns
   * its status. The executor proceeds only on `approved` — a
   * withdrawal committed between the resume read and this claim is
   * observed here and execution aborts inside the same transaction.
   */
  async claimApprovalForExecution(
    approvalId: string,
    trx: TransactionClientContract
  ): Promise<string | null> {
    return this.approvals.lockApprovalStatusForExecution(approvalId, trx)
  }

  /**
   * Dispatch-time late-landing resolution (K040-R9, guard contract):
   * a copy whose approval was already decided is sent button-less
   * with the decided-outcome text; a still-pending approval's copy
   * sends normally.
   */
  async resolveLateLandingCopy(approvalId: string): Promise<string | null> {
    const approval = await this.approvals.findApprovalById(approvalId)
    if (!approval || approval.status === 'pending') {
      return null
    }
    const recipient = await this.recipients.findRecipientById(approval.userId)
    const locale = recipient?.locale ?? 'en'
    const via =
      approval.decidedVia === 'dashboard' || approval.decidedVia === 'channel'
        ? approval.decidedVia
        : null
    return `${this.approvalText(locale, {
      actionType: approval.actionType,
      display: this.withPreview(
        this.displayFromApproval(approval),
        approval.payload,
        approval.preview
      ),
    })}\n${this.decidedNoteText(locale, approval.status, via)}`
  }

  /** Persists a landed send's external id on its delivery row (K040-R9). */
  async recordDeliveryExternalMessageId(
    deliveryId: string,
    externalMessageId: string
  ): Promise<void> {
    await db.transaction(async (trx) => {
      await this.approvals.updateDeliveryExternalMessageId(deliveryId, externalMessageId, trx)
    })
  }

  /** Localized callback-answer text for ignored presses (K040-R10). */
  async callbackAnswerText(userId: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    return this.t(recipient?.locale ?? 'en', 'callbackIgnored')
  }

  /**
   * Successor display for an edit (K040-R3): fields present in the
   * edited payload (recipient/to, amountMinor/amount, currency,
   * reversible, account/where) override the old approval's display;
   * absent keys keep the old values. Explicit editedDisplay wins.
   */
  private displayForEdit(
    approval: Approval,
    editedPayload: Record<string, unknown>,
    editedDisplay: ApprovalDisplay | undefined
  ): ApprovalDisplay {
    const base = this.displayFromApproval(approval)
    const text = (...keys: string[]): string | null => {
      for (const key of keys) {
        const value = editedPayload[key]
        if (typeof value === 'string' && value.trim() !== '') {
          return value
        }
      }
      return null
    }
    const amount = editedPayload.amountMinor ?? editedPayload.amount
    const derived: ApprovalDisplay = {
      where: text('account', 'targetAccount', 'target_account') ?? base.where,
      to: text('to', 'recipient', 'counterparty') ?? base.to,
      amountMinor:
        typeof amount === 'number' && Number.isFinite(amount) ? amount : base.amountMinor,
      currency: text('currency') ?? base.currency,
      reversible:
        typeof editedPayload.reversible === 'boolean' ? editedPayload.reversible : base.reversible,
    }
    if (!editedDisplay) {
      return derived
    }
    return {
      where: editedDisplay.where ?? derived.where,
      to: editedDisplay.to ?? derived.to,
      amountMinor: editedDisplay.amountMinor ?? derived.amountMinor,
      currency: editedDisplay.currency ?? derived.currency,
      reversible: editedDisplay.reversible ?? derived.reversible,
      whatKey: editedDisplay.whatKey,
      whatParams: editedDisplay.whatParams,
    }
  }

  /** The owner's own version (APR-14). One the tool would refuse is refused now, not after the approval. */
  private async editedVersion(
    approval: Approval,
    { edits, editedPayload }: Pick<DecideOptions, 'edits' | 'editedPayload'>
  ) {
    const payload = edits
      ? withEdits(approval.payload, edits)
      : (editedPayload as Record<string, unknown>)
    const tool = this.tools.get(approval.actionType)
    if (tool) {
      await tool.parametersValidator.validate(payload).catch(() => {
        throw new InvalidApprovalDecisionException('The edited version is not valid.')
      })
    }
    const task = await this.conversations.findTaskForUser(approval.userId, approval.taskId)
    const preview = await this.previewOf(approval.userId, {
      taskId: approval.taskId,
      stepId: approval.taskStepId,
      actionType: approval.actionType,
      payload,
      conversationId: task?.conversationId,
    })
    if (!edits) {
      return { payload, preview }
    }
    // The card's texts never change which thing it is, so its name still holds when
    // the service does not answer now. Its overlaps do not: the time may be new.
    const { account, place, subject } = approval.preview ?? {}
    const known = { account, place, subject }
    return { payload, preview: approval.preview || preview ? { ...known, ...preview } : null }
  }

  private async previewOf(
    userId: string,
    input: {
      taskId: string
      stepId: string
      actionType: string
      payload: Record<string, unknown>
      conversationId?: string
    }
  ): Promise<ApprovalPreview | null> {
    const tool = this.tools.get(input.actionType)
    if (!tool?.previewApproval || !input.conversationId) {
      return null
    }
    const step = await this.conversations.findStepForUser(userId, input.stepId)
    return previewToolCall(
      tool,
      {
        userId,
        conversationId: input.conversationId,
        taskId: input.taskId,
        gatedConnectionId: step?.connectionId ?? undefined,
      },
      input.payload
    )
  }

  /** For reading only: the stored account and recipient are what standing approvals match on. */
  private withPreview(
    display: ApprovalDisplay,
    payload: unknown,
    preview: ApprovalPreview | null
  ): ApprovalDisplay {
    const email = isPlainRecord(payload) ? payload.emailAddress : null
    return {
      ...display,
      where:
        display.where ?? ([preview?.account, preview?.place].filter(Boolean).join(' · ') || null),
      to: display.to ?? (typeof email === 'string' ? email : null),
      preview,
    }
  }

  /**
   * The only decision path (APR-14/24): conditional pending→decided
   * update. Foreign ids 404 (existence hiding, APR-17); a lost race
   * returns `already_decided` with the final status and changes
   * nothing. Edit creates the successor approval first and replaces
   * the step input only after its hash is recorded (APR-14/15).
   */
  async decide(
    actor: Actor,
    approvalId: string,
    decision: ApprovalDecision,
    options: DecideOptions
  ): Promise<DecideResult> {
    if (decision === 'edit' && options.via === 'channel') {
      // Edit is web-only (K040): channels never render an Edit button.
      throw new InvalidApprovalDecisionException(
        'Editing an approval is only available on the web.'
      )
    }
    if (decision === 'edit' && !options.edits && !isPlainRecord(options.editedPayload)) {
      throw new InvalidApprovalDecisionException('Editing requires the edited payload.')
    }
    const approval = await this.approvals.findApprovalForUser(actor.userId, approvalId)
    if (!approval) {
      throw new ApprovalNotFoundException()
    }
    await this.refuseWhileControlling(actor.userId)
    const recipient = await this.recipients.findRecipientById(actor.userId)
    const locale = recipient?.locale ?? 'en'
    const toStatus =
      decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'edited'
    const now = DateTime.now()
    const edited = decision === 'edit' ? await this.editedVersion(approval, options) : null

    return db.transaction(async (trx) => {
      const won = await this.approvals.transitionApproval(
        actor.userId,
        approvalId,
        ['pending'],
        {
          status: toStatus,
          decidedVia: options.via,
          decidedChannelIdentityId: options.channelIdentityId ?? null,
          decidedAt: now,
        },
        trx,
        { requireUnexpired: true }
      )
      if (!won) {
        const current = await this.approvals.findApprovalForUser(actor.userId, approvalId, trx)
        if (current?.status === 'pending') {
          // K040-R6: still pending but past expires_at — the decision
          // loses to expiry even before the sweep flips the row. No
          // execution, no resume enqueue: the sweep owns this row now.
          return { outcome: 'already_expired' as const, status: 'expired', approvalId }
        }
        return {
          outcome: 'already_decided' as const,
          status: current?.status ?? toStatus,
          approvalId,
        }
      }

      await this.activity.append(
        actor,
        {
          action:
            decision === 'approve'
              ? 'approval.approved'
              : decision === 'reject'
                ? 'approval.rejected'
                : 'approval.edited',
          decisionSource: 'user',
          result: decision === 'reject' ? 'rejected' : 'success',
          params: { approvalId, actionType: approval.actionType, via: options.via },
          approvalId,
          taskId: approval.taskId,
        },
        trx
      )

      await this.closeSiblingDeliveries(actor.userId, approval, toStatus, options.via, locale, trx)

      if (edited) {
        const { payload: editedPayload, preview } = edited
        const display = this.displayForEdit(approval, editedPayload, options.editedDisplay)
        const successor = await this.approvals.createApproval(
          {
            userId: actor.userId,
            taskId: approval.taskId,
            taskStepId: approval.taskStepId,
            standingApprovalId: null,
            actionType: approval.actionType,
            payload: editedPayload,
            payloadHash: canonicalPayloadHash(editedPayload),
            preview,
            targetAccount: display.where ?? null,
            recipient: display.to ?? null,
            amountMinor:
              display.amountMinor !== null && display.amountMinor !== undefined
                ? String(display.amountMinor)
                : null,
            currency: display.currency ?? null,
            reversible: display.reversible ?? false,
            status: 'pending',
            expiresAt: now.plus({ milliseconds: APPROVAL_TTL_MS }),
          },
          trx
        )
        // APR-14/15: the step input is replaced ONLY after the new
        // row's hash is recorded — from here the step carries the
        // edited version and the successor approval binds to it.
        await this.conversations.updateStepInput(
          actor.userId,
          approval.taskStepId,
          editedPayload,
          trx
        )
        const allIdentities = await this.outbound.listOutboundIdentitiesForUser(actor.userId)
        const identities = allIdentities.filter((identity) => identity.approvalsEnabled)
        const successorDeliveries = await this.approvals.createDeliveries(
          successor.id,
          [
            { userId: actor.userId, channelIdentityId: null },
            ...identities.map((identity) => ({
              userId: actor.userId,
              channelIdentityId: identity.id,
            })),
          ],
          trx
        )
        const text = this.approvalText(locale, {
          actionType: approval.actionType,
          display: this.withPreview(display, editedPayload, preview),
        })
        const historyText = this.approvalText(locale, { actionType: approval.actionType, display })
        const task = await this.conversations.findTaskForUser(actor.userId, approval.taskId, trx)
        if (task) {
          await this.conversations.appendMessage(
            actor,
            {
              conversationId: task.conversationId,
              role: 'assistant',
              inputType: 'text',
              content: historyText,
              card: { type: 'approval', id: successor.id },
            },
            trx
          )
        }
        for (const identity of identities) {
          await this.outbound.send(identity, text, {
            kind: 'reply',
            buttons: this.channelButtons(locale, successor.id),
            deliveryKey: approvalDeliveryKey(successor.id, identity.id),
            approvalId: successor.id,
            deliveryId: successorDeliveries.find((d) => d.channelIdentityId === identity.id)?.id,
            trx,
          })
        }
        return {
          outcome: 'decided' as const,
          status: toStatus,
          approvalId,
          newApprovalId: successor.id,
        }
      }

      await this.resumeTask(approval, trx)
      return { outcome: 'decided' as const, status: toStatus, approvalId }
    })
  }

  /**
   * Withdraws consent before execution (APR-19): conditional
   * pending|approved→withdrawn. An already-executing or finished
   * step is not undone — the resume re-checks step status and
   * no-ops; the withdrawal still records the owner's intent.
   */
  async withdraw(
    actor: Actor,
    approvalId: string,
    options: { channelIdentityId?: string | null; trx?: TransactionClientContract } = {}
  ): Promise<DecideResult> {
    const approval = await this.approvals.findApprovalForUser(actor.userId, approvalId, options.trx)
    if (!approval) {
      throw new ApprovalNotFoundException()
    }
    const recipient = await this.recipients.findRecipientById(actor.userId)
    const locale = recipient?.locale ?? 'en'
    const via = actor.via === 'channel' ? 'channel' : 'dashboard'
    // K056-R5: callers holding a row lock (third-party edit swap)
    // pass their transaction so the withdrawal lands atomically
    // with the snapshot swap instead of in a side transaction.
    const runWithdraw = async (trx: TransactionClientContract): Promise<DecideResult> => {
      const won = await this.approvals.transitionApproval(
        actor.userId,
        approvalId,
        ['pending', 'approved'],
        {
          status: 'withdrawn',
          decidedVia: via,
          decidedChannelIdentityId: options.channelIdentityId ?? null,
          decidedAt: DateTime.now(),
        },
        trx
      )
      if (!won) {
        const current = await this.approvals.findApprovalForUser(actor.userId, approvalId, trx)
        return {
          outcome: 'already_decided' as const,
          status: current?.status ?? 'withdrawn',
          approvalId,
        }
      }
      await this.activity.append(
        actor,
        {
          action: 'approval.withdrawn',
          decisionSource: 'user',
          result: 'rejected',
          params: { approvalId, actionType: approval.actionType, via },
          approvalId,
          taskId: approval.taskId,
        },
        trx
      )
      await this.closeSiblingDeliveries(actor.userId, approval, 'withdrawn', via, locale, trx)
      await this.resumeTask(approval, trx)
      return { outcome: 'decided' as const, status: 'withdrawn', approvalId }
    }
    if (options.trx) {
      return runWithdraw(options.trx)
    }
    return db.transaction(runWithdraw)
  }

  /**
   * Expiry sweep (TSK-18): every overdue pending approval flips to
   * `expired` (conditional, so a racing decision still wins), closes
   * its channel copies, and resumes the parked task as a failed-step
   * outcome. Driven by the maintenance job on the shared schedule.
   */
  async expirePending(): Promise<number> {
    const overdue = await this.approvals.findExpiredPending(DateTime.now())
    return this.expireAll(overdue)
  }

  /** Closes what still waits for an answer about a task that is over. */
  async expireForTask(userId: string, taskId: string): Promise<number> {
    return this.expireAll(await this.approvals.listPendingForTask(userId, taskId))
  }

  private async expireAll(approvals: Approval[]): Promise<number> {
    const now = DateTime.now()
    let flipped = 0
    for (const pending of approvals) {
      const actor: Actor = { userId: pending.userId, via: 'job' }
      const recipient = await this.recipients.findRecipientById(pending.userId)
      const locale = recipient?.locale ?? 'en'
      const won = await db.transaction(async (trx) => {
        const moved = await this.approvals.transitionApproval(
          pending.userId,
          pending.id,
          ['pending'],
          { status: 'expired', decidedAt: now },
          trx
        )
        if (!moved) {
          return false
        }
        await this.activity.append(
          actor,
          {
            action: 'approval.expired',
            decisionSource: 'automatic',
            result: 'expired',
            params: { approvalId: pending.id, actionType: pending.actionType, via: 'expiry' },
            approvalId: pending.id,
            taskId: pending.taskId,
          },
          trx
        )
        await this.closeSiblingDeliveries(pending.userId, pending, 'expired', null, locale, trx)
        await this.resumeTask(pending, trx)
        return true
      })
      if (won) {
        flipped++
      }
    }
    return flipped
  }

  /**
   * Hands the parked task on after its answer (AG-04); the outbox row
   * commits with the decision (DAC-22). Planner tasks (K053) resume through
   * the background dispatch job, and a screen control session watches its
   * approval by itself (K115).
   */
  private async resumeTask(
    { id, userId, taskId }: Approval,
    trx: TransactionClientContract
  ): Promise<void> {
    const task = await this.conversations.findTaskForUser(userId, taskId, trx)
    const source = isPlainRecord(task?.plan) ? task.plan.source : null
    if (source === 'screen_control') {
      return
    }
    if (source === 'planner') {
      await this.outbox.add(userId, TASK_DISPATCH_JOB_NAME, { taskId }, trx, {
        jobId: taskDispatchJobId(taskId),
      })
      return
    }
    await this.outbox.add(userId, ASSISTANT_RESUME_JOB_NAME, { taskId, approvalId: id }, trx)
  }

  /** Every approval attached to one step (K053 runner reads). */
  async listApprovalsForStep(userId: string, taskId: string, stepId: string): Promise<Approval[]> {
    return this.approvals.listForTaskStep(userId, taskId, stepId)
  }

  /** Instance-level approval read for job-internal resume paths. */
  /** Owner approval count (K046 FGT-07 note, everything scope). */
  async countApprovalsForUser(userId: string): Promise<number> {
    return this.approvals.countForUser(userId)
  }

  /** Pending owner approvals (K057 morning-digest approvals section). */
  async countPendingApprovalsForUser(userId: string): Promise<number> {
    return this.approvals.countPendingForUser(userId)
  }

  /** Approvals attached to the given tasks (K046 FGT-07 note). */
  async countApprovalsForTasks(userId: string, taskIds: string[]): Promise<number> {
    return this.approvals.countForTasks(userId, taskIds)
  }

  /** Per-task approval counts (K052 dashboard inspector): taskId → count. */
  async countApprovalsPerTask(userId: string, taskIds: string[]): Promise<Record<string, number>> {
    const rows = await this.approvals.countForTasksGrouped(userId, taskIds)
    return Object.fromEntries(rows.map((row) => [row.taskId, row.count]))
  }

  /** Approval id+actionType attached to the given tasks (K046 preview items). */
  async listApprovalsForTasks(
    userId: string,
    taskIds: string[]
  ): Promise<Array<{ id: string; actionType: string }>> {
    return this.approvals.listForTasks(userId, taskIds)
  }

  /**
   * K047 export: every approval of the owner as plain rows, payloads
   * included (the user's own action payloads). The payload hash is
   * an integrity digest, not user data — excluded.
   */
  async listApprovalsForUserExport(userId: string) {
    const rows = await this.approvals.listExportForUser(userId)
    return rows.map((row) => ({
      id: row.id,
      taskId: row.taskId,
      taskStepId: row.taskStepId,
      standingApprovalId: row.standingApprovalId,
      actionType: row.actionType,
      payload: row.payload,
      targetAccount: row.targetAccount,
      recipient: row.recipient,
      amountMinor: row.amountMinor,
      currency: row.currency,
      reversible: row.reversible,
      status: row.status,
      decidedVia: row.decidedVia,
      decidedChannelIdentityId: row.decidedChannelIdentityId,
      decidedAt: row.decidedAt?.toISO() ?? null,
      expiresAt: row.expiresAt?.toISO() ?? null,
      createdAt: row.createdAt?.toISO() ?? null,
      updatedAt: row.updatedAt?.toISO() ?? null,
    }))
  }

  /** Every approval id+actionType of the owner (K046 everything preview). */
  async listApprovalsForUser(userId: string): Promise<Array<{ id: string; actionType: string }>> {
    return this.approvals.listForUser(userId)
  }

  async findApprovalById(approvalId: string): Promise<Approval | null> {
    return this.approvals.findApprovalById(approvalId)
  }

  /** Owner-scoped approval read; foreign ids 404 (APR-17). */
  async getApprovalForUser(userId: string, approvalId: string): Promise<Approval> {
    const approval = await this.approvals.findApprovalForUser(userId, approvalId)
    if (!approval) {
      throw new ApprovalNotFoundException()
    }
    return approval
  }

  /** K066: approved approvals of one action type for the owner, newest first (scheduled-fire re-verification). */
  listApprovedByActionForUser(userId: string, actionType: string): Promise<Approval[]> {
    return this.approvals.listApprovedByActionForUser(userId, actionType)
  }

  /** K066-R6: every approved approval of one action type (reconciler sweep). */
  listApprovedByAction(actionType: string): Promise<Approval[]> {
    return this.approvals.listApprovedByAction(actionType)
  }

  /** K066-R3: conditional consumed-stamp claim for scheduled-fire idempotency. */
  claimScheduleApproval(
    approvalId: string,
    expectedDecidedAt: DateTime | null,
    expectedExpiresAt: DateTime | null,
    claimTime: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.approvals.claimScheduleApproval(
      approvalId,
      expectedDecidedAt,
      expectedExpiresAt,
      claimTime,
      trx
    )
  }

  /** K066-R4: release a schedule claim after a pre-accept retryable failure. */
  releaseScheduleApproval(
    approvalId: string,
    claimTime: DateTime,
    decidedAt: DateTime | null,
    expiresAt: DateTime | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    return this.approvals.releaseScheduleApproval(approvalId, claimTime, decidedAt, expiresAt, trx)
  }

  /** True when `payload` still hashes to the approved version (APR-15). */
  payloadMatchesApproval(approval: Approval, payload: unknown): boolean {
    return payloadMatchesHash(payload, approval.payloadHash)
  }

  /**
   * Channel button press (CH-02/03): parses the callback payload,
   * decides as the linked owner (unlinked senders never reach here —
   * ingest drops them, CH-05), and returns the localized callback
   * answer text. Edit presses do not exist on channels (no Edit
   * button is rendered there — web only, K040).
   */
  async handleChannelCallback(input: {
    userId: string
    channelIdentityId: string
    callbackData: string | undefined | null
  }): Promise<ChannelCallbackResult> {
    const parsed = parseApprovalCallbackData(input.callbackData)
    if (!parsed) {
      return { outcome: 'ignored', text: await this.callbackAnswerText(input.userId) }
    }
    const recipient = await this.recipients.findRecipientById(input.userId)
    const locale = recipient?.locale ?? 'en'
    if (await this.screenControl.isControlling(input.userId)) {
      return { outcome: 'ignored', text: this.t(locale, 'callbackScreenControl') }
    }
    const result = await this.decide(
      { userId: input.userId, via: 'channel' },
      parsed.approvalId,
      parsed.decision,
      { via: 'channel', channelIdentityId: input.channelIdentityId }
    )
    const key =
      result.outcome === 'decided'
        ? parsed.decision === 'approve'
          ? 'callbackApproved'
          : 'callbackRejected'
        : 'callbackAlreadyDecided'
    return {
      outcome: result.outcome === 'already_expired' ? 'already_decided' : result.outcome,
      status: result.status,
      approvalId: parsed.approvalId,
      text: this.t(locale, key),
    }
  }

  async listStandingApprovals(userId: string): Promise<StandingApproval[]> {
    return this.approvals.listStandingForUser(userId)
  }

  /**
   * Creates a narrow standing pre-approval (APR-20..23): one action
   * type, a named counterparty (always required, K040-R7), a mandatory
   * cap for payments (APR-22, also the DB CHECK), expiry capped at
   * 30 days from creation. Password/secret shares and APR-08/09
   * types are refused outright.
   */
  async createStandingApproval(
    actor: Actor,
    input: CreateStandingApprovalInput
  ): Promise<StandingApproval> {
    await this.refuseWhileControlling(actor.userId)
    const actionType = normalizeActionType(input.actionType)
    if (!actionType) {
      throw new StandingApprovalValidationException('invalid_constraints')
    }
    if (isRefusedApprovalActionType(actionType)) {
      throw new StandingApprovalValidationException('password_sharing_refused')
    }
    if (NON_PREAPPROVABLE_ACTION_TYPES[actionType] === true) {
      throw new StandingApprovalValidationException('not_preapprovable')
    }
    const amountCapMinor = input.amountCapMinor ?? null
    if (amountCapMinor !== null && (!Number.isInteger(amountCapMinor) || amountCapMinor < 0)) {
      throw new StandingApprovalValidationException('invalid_amount')
    }
    if (actionType === 'payment' && amountCapMinor === null) {
      throw new StandingApprovalValidationException('payment_cap_required')
    }
    const counterparty = input.counterparty?.trim() ? input.counterparty.trim() : null
    if (!counterparty) {
      throw new StandingApprovalValidationException('counterparty_required')
    }
    const currency = input.currency?.trim() ? input.currency.trim().toUpperCase() : null
    if (amountCapMinor !== null && !currency) {
      throw new StandingApprovalValidationException('currency_required')
    }
    if (input.constraints) {
      validateConstraints(input.constraints)
    }
    const now = this.now()
    const expiresAt =
      input.expiresAt ??
      (input.expiresInDays !== null && input.expiresInDays !== undefined
        ? now.plus({ days: input.expiresInDays })
        : now.plus({ milliseconds: STANDING_APPROVAL_TTL_MS }))
    if (expiresAt <= now) {
      throw new StandingApprovalValidationException('expiry_in_past')
    }
    if (expiresAt > now.plus({ milliseconds: STANDING_APPROVAL_TTL_MS })) {
      throw new StandingApprovalValidationException('expiry_too_far')
    }
    return db.transaction(async (trx) =>
      this.approvals.createStandingApproval(
        {
          userId: actor.userId,
          actionType,
          counterparty,
          amountCapMinor: amountCapMinor !== null ? String(amountCapMinor) : null,
          currency,
          constraints: input.constraints ? { ...input.constraints } : null,
          expiresAt,
        },
        trx
      )
    )
  }

  /** Cancels (revokes) a standing approval (APR-23). Foreign ids 404. */
  async cancelStandingApproval(actor: Actor, standingId: string): Promise<void> {
    const revoked = await db.transaction(async (trx) =>
      this.approvals.revokeStandingApproval(actor.userId, standingId, trx)
    )
    if (!revoked) {
      throw new ApprovalNotFoundException()
    }
  }

  /**
   * SCN-21: with the mouse in its hands, the assistant could press Approve
   * itself, on the site, in the app or in Telegram.
   */
  private async refuseWhileControlling(userId: string): Promise<void> {
    if (await this.screenControl.isControlling(userId)) {
      throw new ScreenControlActiveException()
    }
  }

  private async findStandingMatch(
    userId: string,
    input: RequestApprovalInput,
    now: DateTime,
    timezone: string
  ): Promise<StandingApproval | null> {
    const candidates = await this.approvals.findActiveStandingForAction(
      userId,
      input.actionType,
      now
    )
    for (const candidate of candidates) {
      if (this.standingMatches(candidate, input.display, now, timezone)) {
        return candidate
      }
    }
    return null
  }

  /**
   * APR-20..22 match: same action type (query-side), named
   * counterparty when the standing approval names one, amount within
   * the cap (and currency agreement) when capped, and inside the
   * constraints window when one is set.
   */
  private standingMatches(
    standing: StandingApproval,
    display: ApprovalDisplay,
    now: DateTime,
    userTimezone: string
  ): boolean {
    if (standing.counterparty) {
      const to = display.to?.trim().toLowerCase()
      if (!to || to !== standing.counterparty.trim().toLowerCase()) {
        return false
      }
    }
    if (standing.amountCapMinor !== null) {
      if (
        display.amountMinor === null ||
        display.amountMinor === undefined ||
        display.amountMinor > Number(standing.amountCapMinor)
      ) {
        return false
      }
      if (standing.currency) {
        if (!display.currency || display.currency.toUpperCase() !== standing.currency) {
          return false
        }
      }
    }
    const constraints = isPlainRecord(standing.constraints)
      ? (standing.constraints as StandingConstraints)
      : null
    if (constraints) {
      const zone = constraints.timezone ?? userTimezone
      const local = DateTime.fromJSDate(now.toJSDate(), { zone })
      if (!local.isValid) {
        return false
      }
      if (constraints.weekdays && !constraints.weekdays.includes(local.weekday)) {
        return false
      }
      if (constraints.hoursStart || constraints.hoursEnd) {
        const start = constraints.hoursStart ? minutesOfDay(constraints.hoursStart) : 0
        const end = constraints.hoursEnd ? minutesOfDay(constraints.hoursEnd) : 24 * 60
        const current = local.hour * 60 + local.minute
        const inside =
          end > start ? current >= start && current < end : current >= start || current < end
        if (!inside) {
          return false
        }
      }
    }
    return true
  }

  /**
   * Closes every channel copy after the first answer wins (APR-24):
   * edits the sent message to drop the buttons and note the deciding
   * source. Copies whose send has not landed yet have no external id
   * to edit — their buttons land already-decided only via the web
   * state; the delivery row still records the destination.
   */
  private async closeSiblingDeliveries(
    userId: string,
    approval: Approval,
    status: string,
    via: 'dashboard' | 'channel' | null,
    locale: string,
    trx: TransactionClientContract
  ): Promise<void> {
    const deliveries = await this.approvals.findDeliveriesForApproval(userId, approval.id, trx)
    const channelDeliveries = deliveries.filter((delivery) => delivery.channelIdentityId)
    if (channelDeliveries.length === 0) {
      return
    }
    const identities = await this.outbound.listOutboundIdentitiesForUser(userId)
    const closedText = `${this.approvalText(locale, {
      actionType: approval.actionType,
      display: this.withPreview(
        this.displayFromApproval(approval),
        approval.payload,
        approval.preview
      ),
    })}\n${this.decidedNoteText(locale, status, via)}`
    for (const delivery of channelDeliveries) {
      const identity = identities.find((entry) => entry.id === delivery.channelIdentityId)
      if (!identity) {
        continue
      }
      const externalMessageId =
        delivery.externalMessageId ??
        (await this.store.getSentMarker(approvalDeliveryKey(approval.id, identity.id), Date.now()))
      if (!externalMessageId) {
        continue
      }
      await this.outbound.edit(identity, externalMessageId, closedText, {
        deliveryKey: `approval-close:${approval.id}:${identity.id}`,
        trx,
      })
    }
  }

  private displayFromApproval(approval: Approval): ApprovalDisplay {
    const display: ApprovalDisplay = {
      where: approval.targetAccount,
      to: approval.recipient,
      amountMinor: approval.amountMinor !== null ? Number(approval.amountMinor) : null,
      currency: approval.currency,
      reversible: approval.reversible,
    }
    if (normalizeActionType(approval.actionType) === 'scheduled_message') {
      // K056-R1: later copies (late-landing, edit successor) render
      // the same body/time detail from the stored payload.
      const payload = isPlainRecord(approval.payload) ? approval.payload : {}
      const fireAt = typeof payload.fireAt === 'string' ? payload.fireAt : null
      const when = fireAt ? DateTime.fromISO(fireAt) : null
      display.whatParams = {
        body: typeof payload.body === 'string' ? payload.body : '',
        when: when && when.isValid ? when.toLocaleString(DateTime.DATETIME_MED_WITH_WEEKDAY) : '',
        recurrence: typeof payload.recurrence === 'string' ? payload.recurrence : '',
      }
    }
    if (
      ['control_computer', 'work_on_computer'].includes(normalizeActionType(approval.actionType))
    ) {
      const { goal, folder } = isPlainRecord(approval.payload) ? approval.payload : {}
      display.whatParams = {
        goal: typeof goal === 'string' ? goal : '',
        folder: typeof folder === 'string' && folder ? folder : 'Documents/Agento',
      }
    }
    if (normalizeActionType(approval.actionType) === 'screen_control_step') {
      const step = isPlainRecord(approval.payload) ? approval.payload.step : null
      display.whatParams = { step: typeof step === 'string' ? step : '' }
    }
    return display
  }

  /**
   * Approve/Reject buttons for channel copies. Edit is web-only
   * (K040): channels render no Edit button, so an edit press can
   * never arrive from a channel callback.
   */
  private channelButtons(
    locale: string,
    approvalId: string
  ): Array<{ label: string; callbackData: string }> {
    return [
      { label: this.t(locale, 'approve'), callbackData: `approval:approve:${approvalId}` },
      { label: this.t(locale, 'reject'), callbackData: `approval:reject:${approvalId}` },
    ]
  }

  private decidedNoteText(
    locale: string,
    status: string,
    via: 'dashboard' | 'channel' | null
  ): string {
    const outcomeKey =
      status === 'approved'
        ? 'outcomeApproved'
        : status === 'rejected'
          ? 'outcomeRejected'
          : status === 'expired'
            ? 'outcomeExpired'
            : status === 'withdrawn'
              ? 'outcomeWithdrawn'
              : status === 'edited'
                ? 'outcomeEdited'
                : 'outcomeApproved'
    const sourceKey =
      status === 'expired'
        ? 'decidedExpired'
        : via === 'channel'
          ? 'decidedViaChannel'
          : via === 'dashboard'
            ? 'decidedViaDashboard'
            : 'decidedViaSystem'
    return `${this.t(locale, outcomeKey)} — ${this.t(locale, sourceKey)}`
  }

  /** What/where/to/amount/reversible rendering (APR-13), localized (T103). */
  private approvalText(
    locale: string,
    input: { actionType: string; display: ApprovalDisplay }
  ): string {
    const lines: string[] = [
      this.t(locale, 'requestTitle', {
        what: this.whatText(locale, input.actionType, input.display),
      }),
    ]
    if (input.display.where) {
      lines.push(`${this.t(locale, 'whereLabel')}: ${input.display.where}`)
    }
    if (input.display.to) {
      lines.push(`${this.t(locale, 'toLabel')}: ${input.display.to}`)
    }
    if (input.display.amountMinor !== null && input.display.amountMinor !== undefined) {
      lines.push(`${this.t(locale, 'amountLabel')}: ${this.amountText(locale, input.display)}`)
    }
    if (normalizeActionType(input.actionType) === 'scheduled_message') {
      // K056-R1 (APR-13/15): the owner approves the EXACT future
      // send — body verbatim, localized fire time in the owner's
      // timezone, and the recurrence label when recurring. The
      // caller formats `when`/`recurrence` into whatParams (the
      // scheduling service owns the timezone); displayFromApproval
      // re-derives them from the stored payload for later copies.
      const params = input.display.whatParams ?? {}
      if (params.body) {
        lines.push(`${this.t(locale, 'scheduledBodyLabel')}: ${params.body}`)
      }
      if (params.when) {
        lines.push(`${this.t(locale, 'scheduledWhenLabel')}: ${params.when}`)
      }
      if (params.recurrence) {
        lines.push(`${this.t(locale, 'scheduledRecurrenceLabel')}: ${params.recurrence}`)
      }
    }
    const { subject, overlaps = [] } = input.display.preview ?? {}
    if (subject?.title) {
      const from = subject.from ? ` (${subject.from})` : ''
      lines.push(`${this.t(locale, 'subjectLabel')}: ${subject.title.slice(0, 300)}${from}`)
    }
    if (overlaps.length > 0) {
      const titles = overlaps.map(({ title }) => title ?? this.t(locale, 'untitledEvent'))
      lines.push(`${this.t(locale, 'overlapsLabel')}: ${titles.join('، ')}`)
    }
    lines.push(
      `${this.t(locale, 'reversibleLabel')}: ${this.t(
        locale,
        input.display.reversible ? 'reversibleYes' : 'reversibleNo'
      )}`
    )
    return lines.join('\n')
  }

  private amountText(locale: string, display: ApprovalDisplay): string {
    const minor = display.amountMinor ?? 0
    const currency = display.currency?.trim().toUpperCase()
    try {
      if (currency && /^[A-Z]{3}$/.test(currency)) {
        return new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
        }).format(minor / 100)
      }
    } catch {
      // fall through to the plain localized number
    }
    return new Intl.NumberFormat(locale).format(minor)
  }

  private whatText(locale: string, actionType: string, display: ApprovalDisplay): string {
    const key = normalizeActionType(display.whatKey ?? actionType)
    const actionKey = `common.assistant.approvals.actions.${key}`
    // Without a fallback, i18n answers "translation missing: …" and the owner would read that.
    return i18nManager.locale(locale).t(actionKey, display.whatParams ?? {}, actionType)
  }

  private t(locale: string, key: string, params?: Record<string, string>): string {
    return i18nManager.locale(locale).t(`common.assistant.approvals.${key}`, params)
  }
}
