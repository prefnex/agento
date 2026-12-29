import { inject } from '@adonisjs/core'
import type User from '#models/user'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AssistantStatusService, {
  type AssistantStatus,
} from '#services/personalization/assistant_status_service'
import PersonalizationService from '#services/personalization/personalization_service'

export interface AccountOverview {
  user: User
  assistant: { name: string; avatarPreset: string; status: AssistantStatus }
}

/** The signed-in user and their assistant (ACC-28), as every site page shares them. */
@inject()
export default class AccountOverviewService {
  constructor(
    private lifecycle: AccountLifecycleService,
    private personalization: PersonalizationService,
    private statuses: AssistantStatusService
  ) {}

  async forUser(userId: string): Promise<AccountOverview> {
    const user = await this.lifecycle.loadUserWithExpiredPauseResolved(userId)
    if (!user) {
      throw new AccountNotFoundException()
    }
    const profile = await this.personalization.getOrProvisionProfile(userId)
    return {
      user,
      assistant: {
        name: profile.assistantName,
        avatarPreset: profile.avatarPreset,
        status: this.statuses.forUser(user),
      },
    }
  }
}
