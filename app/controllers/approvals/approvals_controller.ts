import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ScreenControlActiveException from '#exceptions/approvals/screen_control_active_exception'
import InvalidApprovalDecisionException from '#exceptions/approvals/invalid_approval_decision_exception'
import ApprovalService, { type DecideResult } from '#services/approvals/approval_service'
import ApprovalTransformer from '#transformers/approvals/approval_transformer'
import { decideApprovalValidator } from '#validators/approvals/approval_validators'

/**
 * Web approval surfaces (K040): the card data endpoint the dashboard
 * chat renders (K042) and the decide endpoint behind its
 * Approve/Reject/Edit buttons. Owner-scoped reads with
 * existence-hiding 404s for
 * foreign ids (APR-17, IAM-12); the decision itself is the service's
 * conditional first-answer-wins update (APR-24).
 */
@inject()
export default class ApprovalsController {
  constructor(private approvals: ApprovalService) {}

  async show({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const approval = await this.approvals.getApprovalForUser(user.id, params.id)
    return response.json(new ApprovalTransformer(approval).toObject())
  }

  /** K040-Q2: withdraw consent before execution (APR-19), same policy/404 semantics as decide. */
  async withdraw({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const result = await this.approvals.withdraw({ userId: user.id, via: 'dashboard' }, params.id)
    if (request.header('X-Inertia')) {
      if (result.outcome !== 'decided') {
        session.flash('error', i18n.t('errors.APPROVAL_CLOSED'))
      }
      return response.redirect().back()
    }
    return response.json(result)
  }

  async decide({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(decideApprovalValidator)
    // The chat card submits a form, and shows the page again after it.
    const isForm = Boolean(request.header('X-Inertia'))
    let result: DecideResult
    try {
      result = await this.approvals.decide(
        { userId: user.id, via: 'dashboard' },
        params.id,
        payload.decision,
        { via: 'dashboard', editedPayload: payload.editedPayload, edits: payload.edits }
      )
    } catch (error) {
      const isKnown =
        error instanceof ScreenControlActiveException ||
        error instanceof InvalidApprovalDecisionException
      if (isForm && isKnown) {
        session.flash('error', i18n.t(`errors.${error.code}`))
        return response.redirect().back()
      }
      throw error
    }
    if (isForm) {
      if (result.outcome !== 'decided') {
        session.flash('error', i18n.t('errors.APPROVAL_CLOSED'))
      }
      return response.redirect().back()
    }
    return response.json(result)
  }
}
