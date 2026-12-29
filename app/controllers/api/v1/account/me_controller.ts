import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import AccountOverviewService from '#services/account/account_overview_service'
import AssistantSummaryTransformer from '#transformers/personalization/assistant_summary_transformer'
import ClosedAccountTransformer from '#transformers/account/closed_account_transformer'
import UserTransformer from '#transformers/user_transformer'

@inject()
export default class MeController {
  constructor(private overview: AccountOverviewService) {}

  async show({ auth, bouncer, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { user, assistant, theme, ideasCount } = await this.overview.forUser(
      auth.getUserOrFail().id
    )
    return serialize({
      user: UserTransformer.transform(user),
      assistant: AssistantSummaryTransformer.transform(assistant),
      theme,
      ideasCount,
      closure:
        user.status === 'closed'
          ? new ClosedAccountTransformer({
              closedAt: user.closedAt,
              purgeAfter: user.purgeAfter,
            }).toObject()
          : null,
    })
  }
}
