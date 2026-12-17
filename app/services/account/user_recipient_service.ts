import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import UserRepository from '#repositories/account/user_repository'

export interface UserRecipient {
  id: string
  email: string
  fullName: string | null
  locale: string
  timezone: string
}

@inject()
export default class UserRecipientService {
  constructor(private userRepository: UserRepository) {}

  async findRecipientById(userId: string): Promise<UserRecipient | null> {
    const user = await this.userRepository.findById(userId)
    if (!user) return null

    const raw = user as unknown as { locale?: unknown; timezone?: unknown }
    const candidateLocale = typeof raw.locale === 'string' ? raw.locale : undefined
    const locale =
      candidateLocale && i18nManager.supportedLocales().includes(candidateLocale)
        ? candidateLocale
        : i18nManager.defaultLocale
    const timezone =
      typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : 'UTC'

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName ?? null,
      locale,
      timezone,
    }
  }
}
