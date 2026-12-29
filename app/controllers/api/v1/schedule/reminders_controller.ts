import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ReminderService from '#services/schedule/reminder_service'
import {
  createReminderValidator,
  snoozeReminderValidator,
  updateReminderValidator,
} from '#validators/schedule/schedule_validators'

@inject()
export default class RemindersController {
  constructor(private reminders: ReminderService) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const form = await ctx.request.validateUsing(createReminderValidator)
    await this.reminders.createFromForm(actor, form)
    return ctx.response.status(201)
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const form = await ctx.request.validateUsing(updateReminderValidator)
    await this.reminders.updateFromForm(actor, ctx.params.id, form)
    return ctx.response.noContent()
  }

  async cancel(ctx: HttpContext) {
    await this.reminders.cancelReminder(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async snooze(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { minutes, occurrenceAt } = await ctx.request.validateUsing(snoozeReminderValidator)
    await this.reminders.snoozeReminder(actor, ctx.params.id, minutes ?? 60, occurrenceAt ?? null)
    return ctx.response.noContent()
  }
}
