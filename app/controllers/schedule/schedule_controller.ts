import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import ReminderService from '#services/schedule/reminder_service'
import ScheduleDashboardService from '#services/schedule/schedule_dashboard_service'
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
    private reminders: ReminderService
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
    await this.reminders.createReminder(
      { userId: user.id, via: 'dashboard' },
      {
        body: payload.body,
        fireAt: payload.fireAt,
        recurrence: payload.recurrence,
        conversationId: null,
      }
    )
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

  async snoozeReminder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(snoozeReminderValidator)
    await this.reminders.snoozeReminder(
      { userId: user.id, via: 'dashboard' },
      ctx.params.id,
      payload.minutes ?? 60,
      payload.occurrenceAt ?? null
    )
    ctx.session.flash('success', ctx.i18n.t('schedule.saved'))
    return ctx.response.redirect().back()
  }
}
