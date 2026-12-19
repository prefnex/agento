import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import type User from '#models/user'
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
    return this.toRecipient(user)
  }

  /** Every account id (K047-R3: retention purge applies the instance default to unset accounts). */
  async listAllUserIds(): Promise<string[]> {
    return this.userRepository.listAllIds()
  }

  /** Active instance admins as recipients (system alerts fan out to them). */
  async listInstanceAdmins(): Promise<UserRecipient[]> {
    const admins = await this.userRepository.listInstanceAdmins()
    return admins.map((user) => this.toRecipient(user))
  }

  private toRecipient(user: User): UserRecipient {
    const locale =
      user.locale && i18nManager.supportedLocales().includes(user.locale)
        ? user.locale
        : i18nManager.defaultLocale
    const timezone = user.timezone?.trim() ? user.timezone.trim() : 'UTC'

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName ?? null,
      locale,
      timezone,
    }
  }
}
