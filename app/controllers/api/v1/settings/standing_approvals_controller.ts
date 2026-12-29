import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ApprovalService from '#services/approvals/approval_service'
import SettingsDataService from '#services/settings/settings_data_service'
import { createStandingApprovalValidator } from '#validators/approvals/approval_validators'

/** What the assistant may do without asking each time (APR-23). */
@inject()
export default class StandingApprovalsController {
  constructor(
    private settings: SettingsDataService,
    private approvals: ApprovalService
  ) {}

  async index(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(await this.settings.approvalsData(ctx.auth.getUserOrFail()))
  }

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { amountCapMinor, currency, expiresInDays, ...rest } = await ctx.request.validateUsing(
      createStandingApprovalValidator
    )
    await this.approvals.createStandingApproval(actor, {
      ...rest,
      amountCapMinor: amountCapMinor ?? null,
      currency: currency ?? null,
      expiresInDays: expiresInDays ?? null,
    })
    return ctx.response.status(201)
  }

  async destroy(ctx: HttpContext) {
    await this.approvals.cancelStandingApproval(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
