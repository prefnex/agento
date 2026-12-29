import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ApprovalClosedException from '#exceptions/approvals/approval_closed_exception'
import ApprovalService, { type DecideResult } from '#services/approvals/approval_service'
import ApprovalTransformer from '#transformers/approvals/approval_transformer'
import { decideApprovalValidator } from '#validators/approvals/approval_validators'

/** Another answer, or the expiry, came first (APR-24). */
function decided(result: Pick<DecideResult, 'outcome' | 'status' | 'newApprovalId'>) {
  if (result.outcome !== 'decided') {
    throw new ApprovalClosedException(result.status)
  }
  return { status: result.status, newApprovalId: result.newApprovalId ?? null }
}

@inject()
export default class ApprovalsController {
  constructor(private approvals: ApprovalService) {}

  async show(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const approval = await this.approvals.getApprovalForUser(userId, ctx.params.id)
    return ctx.serialize(ApprovalTransformer.transform(approval))
  }

  /** The app is the dashboard for approvals: same owner, same full view (APR-17). */
  async decide(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { decision, editedPayload, edits } =
      await ctx.request.validateUsing(decideApprovalValidator)
    const result = await this.approvals.decide(actor, ctx.params.id, decision, {
      via: 'dashboard',
      editedPayload,
      edits,
    })
    return ctx.serialize(decided(result))
  }

  async withdraw(ctx: HttpContext) {
    const actor = await appActor(ctx)
    return ctx.serialize(decided(await this.approvals.withdraw(actor, ctx.params.id)))
  }
}
