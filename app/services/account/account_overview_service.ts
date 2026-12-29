import { inject } from '@adonisjs/core'
import type User from '#models/user'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AssistantStatusService, {
  type AssistantStatus,
} from '#services/personalization/assistant_status_service'
import PersonalizationService from '#services/personalization/personalization_service'
import ThemeService from '#services/appearance/theme_service'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import type { Theme } from '#theme/defaults'

export interface AccountOverview {
  user: User
  assistant: { name: string; avatarPreset: string; status: AssistantStatus }
  /** The merged theme the account's screens are drawn with (UI-12). */
  theme: Theme
  ideasCount: number
}

/** The signed-in user and their assistant (ACC-28), as every site page shares them. */
@inject()
export default class AccountOverviewService {
  constructor(
    private lifecycle: AccountLifecycleService,
    private personalization: PersonalizationService,
    private statuses: AssistantStatusService,
    private themes: ThemeService,
    private ideas: AssistantIdeasService
  ) {}

  async forUser(userId: string): Promise<AccountOverview> {
    const user = await this.lifecycle.loadUserWithExpiredPauseResolved(userId)
    if (!user) {
      throw new AccountNotFoundException()
    }
    const profile = await this.personalization.getOrProvisionProfile(userId)
    const [resolution, ideasCount] = await Promise.all([
      this.themes.resolve({ userId, avatarPreset: profile.avatarPreset }),
      this.ideas.countOpenForUser(userId),
    ])
    return {
      user,
      assistant: {
        name: profile.assistantName,
        avatarPreset: profile.avatarPreset,
        status: this.statuses.forUser(user),
      },
      theme: resolution.theme.theme,
      ideasCount,
    }
  }
}
