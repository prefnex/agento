import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import MonitorService from '#services/monitoring/monitor_service'
import ScheduleDashboardService from '#services/schedule/schedule_dashboard_service'
import SuggestionService from '#services/schedule/suggestion_service'
import MonitorTransformer from '#transformers/schedule/monitor_transformer'
import ReminderTransformer from '#transformers/schedule/reminder_transformer'
import {
  extendMonitorValidator,
  saveDigestValidator,
} from '#validators/schedule/schedule_validators'

/** The schedule screen, its monitors and digest, and the suggestions shown in the chat. */
@inject()
export default class ScheduleController {
  constructor(
    private dashboard: ScheduleDashboardService,
    private monitors: MonitorService,
    private suggestions: SuggestionService
  ) {}

  async index(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const data = await this.dashboard.getDashboard(userId, ctx.i18n.locale)
    return ctx.serialize({
      reminders: ReminderTransformer.transform(data.reminders),
      monitors: MonitorTransformer.transform(data.monitors),
      digest: data.digest,
    })
  }

  async stopMonitor(ctx: HttpContext) {
    await this.monitors.stopMonitor(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async extendMonitor(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { days } = await ctx.request.validateUsing(extendMonitorValidator)
    await this.monitors.extendMonitor(actor, ctx.params.id, days)
    return ctx.response.noContent()
  }

  async saveDigest(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { enabled, time, sections } = await ctx.request.validateUsing(saveDigestValidator)
    await this.monitors.setDigest(actor, { enabled, time: time || undefined, sections })
    return ctx.response.noContent()
  }

  async acceptSuggestion(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { outcome } = await this.suggestions.acceptSuggestion(actor, ctx.params.id)
    return ctx.serialize({ outcome })
  }

  async dismissSuggestion(ctx: HttpContext) {
    await this.suggestions.dismissSuggestion(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
