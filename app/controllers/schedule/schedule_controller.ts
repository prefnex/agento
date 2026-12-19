import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import ReminderService from '#services/schedule/reminder_service'
import SuggestionService from '#services/schedule/suggestion_service'
import ScheduleDashboardService from '#services/schedule/schedule_dashboard_service'
import InvalidReminderRequestException from '#exceptions/schedule/invalid_reminder_request_exception'
import ReminderTransformer from '#transformers/schedule/reminder_transformer'
import {
  createReminderValidator,
  snoozeReminderValidator,
  updateReminderValidator,
} from '#validators/schedule/schedule_validators'

/**
 * Schedule dashboard (K055, screens §3.7): the reminders tab —
 * rows with big tabular time, body, recurrence label and channel,
 * create/edit dialog, snooze and cancel. All writes are
 * owner-scoped through the reminder service; foreign ids 404.
 * Empty form schedule fields arrive as blank strings and are
 * normalized away before the service sees them.
 */
@inject()
export default class ScheduleController {
  constructor(
    private dashboard: ScheduleDashboardService,
    private reminders: ReminderService,
    private suggestions: SuggestionService
  ) {}

  async index(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const data = await this.dashboard.getDashboard(user.id, ctx.i18n.locale)
    return ctx.inertia.render('schedule/index', {
      reminders: data.reminders.map((reminder) => new ReminderTransformer(reminder).toObject()),
      ...pageMessages(ctx.i18n, 'schedule'),
    })
  }

  async storeReminder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(createReminderValidator)
    if (payload.kind === 'third_party') {
      // K056/SCH-05: scheduled through the exact-version approval —
      // the message can only fire after the owner approves it.
      await this.reminders.createThirdPartyReminder(
        { userId: user.id, via: 'dashboard' },
        {
          recipient: {
            channel: payload.recipientChannel ?? '',
            externalId: payload.recipientExternalId ?? '',
          },
          body: payload.body,
          fireAt: payload.fireAt,
          recurrence: payload.recurrence,
          conversationId: null,
        }
      )
    } else {
      await this.reminders.createReminder(
        { userId: user.id, via: 'dashboard' },
        {
          body: payload.body,
          fireAt: payload.fireAt,
          recurrence: payload.recurrence,
          conversationId: null,
        }
      )
    }
    ctx.session.flash('success', ctx.i18n.t('schedule.saved'))
    return ctx.response.redirect().back()
  }

  async updateReminder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(updateReminderValidator)
    await this.reminders.updateReminder({ userId: user.id, via: 'dashboard' }, ctx.params.id, {
      body: payload.body,
      fireAt: payload.fireAt,
      recurrence: payload.recurrence,
      recipient:
        payload.recipientChannel && payload.recipientExternalId
          ? { channel: payload.recipientChannel, externalId: payload.recipientExternalId }
          : undefined,
    })
    ctx.session.flash('success', ctx.i18n.t('schedule.saved'))
    return ctx.response.redirect().back()
  }

  async cancelReminder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.reminders.cancelReminder({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('schedule.saved'))
    return ctx.response.redirect().back()
  }

  /** SCH-06 one-tap accept from the web suggestion card (K056). */
  async acceptSuggestion(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.suggestions.acceptSuggestion({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('schedule.suggestion.acceptFlash'))
    return ctx.response.redirect().back()
  }

  /** SCH-06 dismiss from the web suggestion card (K056). */
  async dismissSuggestion(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.suggestions.dismissSuggestion({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('schedule.suggestion.dismissFlash'))
    return ctx.response.redirect().back()
  }

  async snoozeReminder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(snoozeReminderValidator)
    try {
      await this.reminders.snoozeReminder(
        { userId: user.id, via: 'dashboard' },
        ctx.params.id,
        payload.minutes ?? 60
      )
    } catch (error) {
      // K056-R4: a refused snooze (e.g. a third-party row's approved
      // instant) is a flash + redirect, never a bare 422 page.
      if (error instanceof InvalidReminderRequestException) {
        ctx.session.flash('error', ctx.i18n.t('schedule.snoozeRefused'))
        return ctx.response.redirect().back()
      }
      throw error
    }
    ctx.session.flash('success', ctx.i18n.t('schedule.saved'))
    return ctx.response.redirect().back()
  }
}
