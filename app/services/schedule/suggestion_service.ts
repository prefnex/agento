import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import ReminderService, { recurrenceLabel } from '#services/schedule/reminder_service'
import ConversationService from '#services/conversations/conversation_service'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import ThemeService from '#services/appearance/theme_service'
import TaskPlanningService, { type PlannerStepInput } from '#services/tasks/task_planning_service'
import { canonicalPayloadHash } from '#services/approvals/payload_hash'
import type { Actor } from '#services/actor'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import SuggestionNotFoundException from '#exceptions/schedule/suggestion_not_found_exception'

export type SuggestionKind = 'reminder' | 'task'

export interface ReminderSuggestionDraft {
  body: string
  recurrence: string
}

export interface TaskSuggestionStepDraft {
  kind: string
  title: string
  toolName?: string
  input?: Record<string, unknown>
}

export interface TaskSuggestionDraft {
  title: string
  steps?: TaskSuggestionStepDraft[]
  /** Stored on the created task's plan (K053 has no recurring runner yet). */
  recurrence?: string
}

export type SuggestionDraft = ReminderSuggestionDraft | TaskSuggestionDraft

export interface SuggestRecurrenceInput {
  conversationId: string
  kind: SuggestionKind
  draft: SuggestionDraft
}

export type SuggestRecurrenceOutcome =
  | { outcome: 'suggested'; messageId: string }
  | { outcome: 'suppressed'; reason: 'preferences_off' | 'dismissed' }

export type AcceptSuggestionOutcome =
  | { outcome: 'accepted'; kind: SuggestionKind; createdId: string }
  | { outcome: 'already_accepted' | 'already_dismissed' }

export type DismissSuggestionOutcome =
  { outcome: 'dismissed' } | { outcome: 'already_accepted' | 'already_dismissed' }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface SuggestionAction {
  kind: SuggestionKind
  draft: Record<string, unknown>
}

/** Reads the live suggestion action out of a stored card (null = not a suggestion). */
function suggestionAction(card: unknown): SuggestionAction | null {
  if (!isPlainRecord(card) || card.type !== 'suggestion' || !isPlainRecord(card.action)) {
    return null
  }
  const kind = card.action.kind
  if (kind !== 'reminder' && kind !== 'task') {
    return null
  }
  if (!isPlainRecord(card.action.draft)) {
    return null
  }
  return { kind, draft: card.action.draft }
}

/**
 * In-chat recurrence suggestions (K056, SCH-06 + SCH-04 toggle):
 * the run may emit a one-tap suggestion card
 * (`{type:'suggestion', action:{kind, draft}}`) only while
 * `user_preferences.reminder_suggestions` is on, and a draft the
 * owner dismissed in this conversation is never re-emitted here.
 * Accepting re-validates the stored draft through the owning
 * service (reminder engine / task planner), stamps the card
 * `accepted` in place (one tap can never create twice) and
 * confirms in the same chat. The card rides the web message card
 * and Telegram inline buttons alike.
 */
@inject()
export default class SuggestionService {
  constructor(
    private reminders: ReminderService,
    private conversations: ConversationService,
    private activity: ActivityService,
    private recipients: UserRecipientService,
    private outbound: OutboundDeliveryService,
    private themes: ThemeService,
    private planning: TaskPlanningService
  ) {}

  private async localeText(
    userId: string,
    key: string,
    params?: Record<string, string>
  ): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    const locale = recipient?.locale ?? i18nManager.defaultLocale
    return i18nManager.locale(locale).t(key, params)
  }

  private validateSteps(steps: TaskSuggestionStepDraft[] | undefined): PlannerStepInput[] | null {
    if (!steps || steps.length === 0) {
      return null
    }
    const validated: PlannerStepInput[] = []
    for (const step of steps) {
      const kind = step?.kind?.trim()
      const title = step?.title?.trim()
      // Shape only here: the step-kind enum and tool registry are
      // the planner's to validate at accept time (planTask).
      if (!kind || !title || title.length > 200) {
        throw new InvalidTaskPlanException('invalid_step')
      }
      validated.push({
        kind: kind as PlannerStepInput['kind'],
        title,
        ...(step.toolName?.trim() ? { toolName: step.toolName.trim() } : {}),
        ...(isPlainRecord(step.input) ? { input: step.input } : {}),
      })
    }
    return validated
  }

  /**
   * Emits (or suppresses) a suggestion card in one conversation.
   * The draft is validated here so a malformed proposal fails the
   * tool call honestly instead of landing a dead card.
   */
  async suggestRecurrence(
    actor: Actor,
    input: SuggestRecurrenceInput
  ): Promise<SuggestRecurrenceOutcome> {
    if (!(await this.themes.reminderSuggestionsEnabled(actor.userId))) {
      return { outcome: 'suppressed', reason: 'preferences_off' }
    }
    const recipient = await this.recipients.findRecipientById(actor.userId)
    const locale = recipient?.locale ?? i18nManager.defaultLocale
    const timezone = recipient?.timezone ?? 'UTC'
    let action: SuggestionAction
    let content: string
    if (input.kind === 'reminder') {
      const draft = input.draft as ReminderSuggestionDraft
      const body = draft?.body?.trim()
      if (!body || body.length > 1000) {
        throw new InvalidReminderRequestException('body_required')
      }
      const recurrence = draft?.recurrence?.trim()
      if (!recurrence) {
        throw new InvalidReminderRequestException('schedule_required')
      }
      const validated = this.reminders.validateRecurrence(recurrence, DateTime.now(), timezone)
      action = { kind: 'reminder', draft: { body, recurrence: validated.recurrence } }
      content = i18nManager.locale(locale).t('schedule.suggestion.text', {
        recurrence: recurrenceLabel(locale, validated.recurrence),
      })
    } else {
      const draft = input.draft as TaskSuggestionDraft
      const title = draft?.title?.trim()
      if (!title || title.length > 200) {
        throw new InvalidTaskPlanException('missing_title')
      }
      const steps = this.validateSteps(draft.steps)
      let recurrence: string | undefined
      if (draft.recurrence?.trim()) {
        recurrence = this.reminders.validateRecurrence(
          draft.recurrence.trim(),
          DateTime.now(),
          timezone
        ).recurrence
      }
      action = {
        kind: 'task',
        draft: {
          title,
          ...(steps ? { steps: draft.steps } : {}),
          ...(recurrence ? { recurrence } : {}),
        },
      }
      content = i18nManager.locale(locale).t('schedule.suggestion.taskText', { title })
    }

    const draftHash = canonicalPayloadHash(action).toString('hex')
    const recent = await this.conversations.findSuggestionCardsForConversation(
      actor.userId,
      input.conversationId,
      50
    )
    const dismissed = recent.some((message) => {
      const card = message.card as Record<string, unknown> | null
      return card?.status === 'dismissed' && card?.draftHash === draftHash
    })
    if (dismissed) {
      return { outcome: 'suppressed', reason: 'dismissed' }
    }

    const message = await db.transaction(async (trx) =>
      this.conversations.appendMessage(
        actor,
        {
          conversationId: input.conversationId,
          role: 'assistant',
          inputType: 'text',
          content,
          card: {
            type: 'suggestion',
            action: { kind: action.kind, draft: action.draft },
            status: 'pending',
            draftHash,
          },
        },
        trx
      )
    )

    // Channel copy with one-tap buttons (best effort after commit,
    // K055 fire-delivery precedent): the durable card above is the
    // record; a channel failure never rolls the suggestion back.
    try {
      const conversation = await this.conversations.getConversationForUser(
        actor.userId,
        input.conversationId
      )
      const identity = conversation.channelIdentityId
        ? await this.outbound.findOutboundIdentityById(actor.userId, conversation.channelIdentityId)
        : null
      if (identity) {
        const labels = i18nManager.locale(locale)
        await this.outbound.send(identity, content, {
          kind: 'reply',
          deliveryKey: `suggestion:${message.id}:${identity.id}`,
          buttons: [
            {
              label: labels.t('schedule.suggestion.accept'),
              callbackData: `suggestion_go:${message.id}`,
            },
            {
              label: labels.t('schedule.suggestion.dismiss'),
              callbackData: `suggestion_no:${message.id}`,
            },
          ],
        })
      }
    } catch (error) {
      logger.use('app').warn(
        {
          messageId: message.id,
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Suggestion channel copy failed; the in-chat card already landed'
      )
    }
    return { outcome: 'suggested', messageId: message.id }
  }

  /** Loads a pending suggestion card or 404s (existence hiding). */
  private async loadSuggestion(userId: string, messageId: string) {
    const message = await this.conversations.findMessageForUser(userId, messageId)
    const action = message ? suggestionAction(message.card) : null
    if (!message || !action) {
      throw new SuggestionNotFoundException()
    }
    const card = message.card as Record<string, unknown>
    return {
      message,
      action,
      card,
      status: typeof card.status === 'string' ? card.status : 'pending',
    }
  }

  /**
   * One tap on the card: creates the reminder (or planned task)
   * from the stored draft through its owning service, stamps the
   * card `accepted` and confirms in the same chat. A second tap
   * never creates twice.
   *
   * K056-R3 claim-first: the card is conditionally stamped
   * `pending → creating` BEFORE anything is created; only the
   * claim winner creates, then stamps `creating → accepted` with
   * the confirmation in one transaction. A creation failure
   * restores the pending card so the tap can be retried honestly.
   */
  async acceptSuggestion(actor: Actor, messageId: string): Promise<AcceptSuggestionOutcome> {
    const { message, action, card, status } = await this.loadSuggestion(actor.userId, messageId)
    if (status === 'accepted' || status === 'creating') {
      return { outcome: 'already_accepted' }
    }
    if (status === 'dismissed') {
      return { outcome: 'already_dismissed' }
    }
    const claimed = await db.transaction(async (trx) =>
      this.conversations.updateMessageCardWhereStatus(
        actor.userId,
        messageId,
        'pending',
        { ...card, status: 'creating' },
        trx
      )
    )
    if (!claimed) {
      const again = await this.loadSuggestion(actor.userId, messageId)
      return again.status === 'dismissed'
        ? { outcome: 'already_dismissed' }
        : { outcome: 'already_accepted' }
    }
    let createdId: string
    try {
      createdId = await this.createFromDraft(actor, message, action)
    } catch (error) {
      await db
        .transaction(async (trx) => {
          await this.conversations.updateMessageCardWhereStatus(
            actor.userId,
            messageId,
            'creating',
            card,
            trx
          )
        })
        .catch(() => undefined)
      throw error
    }
    const confirmationKey =
      action.kind === 'reminder'
        ? 'schedule.suggestion.acceptedReminder'
        : 'schedule.suggestion.acceptedTask'
    const content = await this.localeText(actor.userId, confirmationKey)
    await db.transaction(async (trx) => {
      const stamped = await this.conversations.updateMessageCardWhereStatus(
        actor.userId,
        messageId,
        'creating',
        { ...card, status: 'accepted', createdId },
        trx
      )
      if (!stamped) {
        throw new Error('Suggestion claim lost after creation')
      }
      await this.conversations.appendMessage(
        actor,
        {
          conversationId: message.conversationId,
          role: 'system',
          inputType: 'text',
          content,
          card:
            action.kind === 'reminder'
              ? { type: 'reminder', id: createdId }
              : { type: 'task', id: createdId },
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'schedule.suggestion_accepted',
          decisionSource: actor.via === 'job' ? 'automatic' : 'user',
          result: 'success',
          params: { messageId, kind: action.kind, createdId },
        },
        trx
      )
    })
    return { outcome: 'accepted', kind: action.kind, createdId }
  }

  /** Creates the reminder/task behind an accepted suggestion draft. */
  private async createFromDraft(
    actor: Actor,
    message: { conversationId: string },
    action: SuggestionAction
  ): Promise<string> {
    let createdId: string
    if (action.kind === 'reminder') {
      const reminder = await this.reminders.createReminder(actor, {
        body: String(action.draft.body ?? ''),
        recurrence: String(action.draft.recurrence ?? ''),
        conversationId: null,
      })
      createdId = reminder.id
    } else {
      const title = String(action.draft.title ?? '').trim()
      if (!title) {
        throw new InvalidTaskPlanException('missing_title')
      }
      const rawSteps = Array.isArray(action.draft.steps)
        ? (action.draft.steps as TaskSuggestionStepDraft[])
        : undefined
      const steps = this.validateSteps(rawSteps) ?? [{ kind: 'input' as const, title }]
      const planned = await this.planning.planTask(actor, {
        title,
        conversationId: message.conversationId,
        steps,
      })
      createdId = planned.taskId
      if (typeof action.draft.recurrence === 'string' && action.draft.recurrence.trim()) {
        const recipient = await this.recipients.findRecipientById(actor.userId)
        const validated = this.reminders.validateRecurrence(
          action.draft.recurrence,
          DateTime.now(),
          recipient?.timezone ?? 'UTC'
        )
        const task = await this.conversations.findTaskForUser(actor.userId, createdId)
        if (task && isPlainRecord(task.plan)) {
          await db.transaction(async (trx) => {
            await this.conversations.updateTaskPlan(
              actor.userId,
              createdId,
              { ...task.plan, recurrence: validated.recurrence },
              trx
            )
          })
        }
      }
    }

    return createdId
  }

  /**
   * Dismisses a suggestion card in place; remembered per
   * conversation. K056-R3: the stamp is a conditional
   * `pending → dismissed` claim in the same transaction as the
   * activity entry — a concurrent accept wins or loses exactly
   * once, never both.
   */
  async dismissSuggestion(actor: Actor, messageId: string): Promise<DismissSuggestionOutcome> {
    const { action, card, status } = await this.loadSuggestion(actor.userId, messageId)
    if (status === 'accepted' || status === 'creating') {
      return { outcome: 'already_accepted' }
    }
    if (status === 'dismissed') {
      return { outcome: 'already_dismissed' }
    }
    const claimed = await db.transaction(async (trx) => {
      const won = await this.conversations.updateMessageCardWhereStatus(
        actor.userId,
        messageId,
        'pending',
        { ...card, status: 'dismissed' },
        trx
      )
      if (won) {
        await this.activity.append(
          actor,
          {
            action: 'schedule.suggestion_dismissed',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'success',
            params: { messageId, kind: action.kind },
          },
          trx
        )
      }
      return won
    })
    if (!claimed) {
      const again = await this.loadSuggestion(actor.userId, messageId)
      return again.status === 'dismissed'
        ? { outcome: 'already_dismissed' }
        : { outcome: 'already_accepted' }
    }
    return { outcome: 'dismissed' }
  }

  /**
   * Telegram button presses on a suggestion copy (K056):
   * `suggestion_go:<messageId>` accepts, `suggestion_no:<messageId>`
   * dismisses. Foreign ids answer "not available" (existence
   * hiding, K055 precedent) and never act.
   */
  async handleChannelCallback(input: {
    userId: string
    callbackData: string | undefined | null
  }): Promise<{ outcome: 'accepted' | 'dismissed' | 'ignored'; text: string }> {
    const match = (input.callbackData ?? '').match(/^suggestion_(go|no):([0-9a-f-]{36})$/i)
    if (!match) {
      return {
        outcome: 'ignored',
        text: await this.localeText(input.userId, 'schedule.suggestion.callbackNotAvailable'),
      }
    }
    const actor: Actor = { userId: input.userId, via: 'channel' }
    try {
      if (match[1] === 'go') {
        const result = await this.acceptSuggestion(actor, match[2])
        return {
          outcome: result.outcome === 'accepted' ? 'accepted' : 'ignored',
          text: await this.localeText(
            input.userId,
            result.outcome === 'accepted'
              ? 'schedule.suggestion.callbackAccepted'
              : 'schedule.suggestion.callbackNotAvailable'
          ),
        }
      }
      const result = await this.dismissSuggestion(actor, match[2])
      return {
        outcome: result.outcome === 'dismissed' ? 'dismissed' : 'ignored',
        text: await this.localeText(
          input.userId,
          result.outcome === 'dismissed'
            ? 'schedule.suggestion.callbackDismissed'
            : 'schedule.suggestion.callbackNotAvailable'
        ),
      }
    } catch (error) {
      if (
        error instanceof SuggestionNotFoundException ||
        error instanceof InvalidReminderRequestException ||
        error instanceof InvalidTaskPlanException
      ) {
        return {
          outcome: 'ignored',
          text: await this.localeText(input.userId, 'schedule.suggestion.callbackNotAvailable'),
        }
      }
      throw error
    }
  }
}
