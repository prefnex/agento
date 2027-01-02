import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type User from '#models/user'
import RegistrationGate from '#contracts/extensions/registration_gate'
import RegistrationLifecycle from '#contracts/extensions/registration_lifecycle'
import UserRepository, {
  type UpdateUserProfileData,
  type UserLocale,
} from '#repositories/account/user_repository'
import ActivityService from '#services/activity/activity_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import LegalSettingsService, { type LegalSettings } from '#services/settings/legal_settings_service'
import TermsAcceptanceRepository from '#repositories/account/terms_acceptance_repository'
import type { Actor, ActorVia } from '#services/actor'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import RegistrationWaitlistedException from '#exceptions/account/registration_waitlisted_exception'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import AgeConfirmationRequiredException from '#exceptions/account/age_confirmation_required_exception'
import TermsAcceptanceRequiredException from '#exceptions/account/terms_acceptance_required_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import EmailVerificationService from '#services/account/email_verification_service'
import MailService from '#services/mail/mail_service'
import PersonalizationService from '#services/personalization/personalization_service'
import ConversationService from '#services/conversations/conversation_service'

export type RegisterAccountResult =
  | { status: 'created'; user: User; requiresEmailVerification: boolean }
  | { status: 'pending_verification' }

export type RegisterResult = RegisterAccountResult

export interface RegisterAccountInput {
  fullName: string | null
  email: string
  password: string
  locale?: string
  timezone?: string
  token?: string | null
  /** Entry point the account is created through; defaults to `dashboard`. */
  via?: ActorVia
  ageConfirmed: boolean
  termsAccepted?: boolean
}

/** The terms to show a signed-in user (ACC-05). */
export interface CurrentTerms {
  required: boolean
  termsVersion: string | null
  termsUrl: string | null
  privacyUrl: string | null
  changeSummary: string | null
}

function normalizeLocale(locale?: string | null): UserLocale {
  return locale === 'ar' || locale === 'en' ? locale : 'en'
}

function normalizeToken(token?: string | null): string | null {
  const trimmed = token?.trim()
  return trimmed ? trimmed : null
}

function normalizeTimezone(timezone?: string | null): string {
  const candidate = timezone?.trim()
  if (!candidate) return 'UTC'
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: candidate })
    return candidate
  } catch {
    return 'UTC'
  }
}

@inject()
export default class AccountService {
  constructor(
    private users: UserRepository,
    private registrationGate: RegistrationGate,
    private registrationLifecycle: RegistrationLifecycle,
    private registrationSettings: RegistrationSettingsService,
    private activity: ActivityService,
    private legalSettings: LegalSettingsService,
    private termsAcceptances: TermsAcceptanceRepository,
    private emailVerification: EmailVerificationService,
    private mail: MailService,
    private personalization: PersonalizationService,
    private conversations: ConversationService
  ) {}

  async isRegistrationAvailable(input?: {
    token?: string | null
    locale?: string
  }): Promise<boolean> {
    if ((await this.users.countAll()) === 0) return true
    if (await this.registrationSettings.isOpenSetting()) return true
    // Ordinary registration is closed: only the lifecycle may keep the form
    // reachable (e.g. for a request carrying an admission token, EXT-13).
    // The token is passed to the lifecycle only, never logged.
    return this.registrationLifecycle.isFormAvailable({
      token: normalizeToken(input?.token),
      locale: normalizeLocale(input?.locale),
    })
  }

  async register(input: RegisterAccountInput): Promise<RegisterAccountResult> {
    if (input.ageConfirmed !== true) {
      throw new AgeConfirmationRequiredException()
    }

    const locale = normalizeLocale(input.locale)
    const timezone = normalizeTimezone(input.timezone)
    const token = normalizeToken(input.token)

    return db.transaction(async (trx) => {
      await this.users.acquireFirstUserLock(trx)

      const existingCount = await this.users.countAll(trx)
      const isFirstUser = existingCount === 0

      // ACC-14: the gate and legal/terms checks run before the duplicate-email
      // lookup, so a closed/waitlisted registration responds identically for
      // new and existing addresses (zero enumeration leak).
      if (!isFirstUser) {
        const decision = await this.registrationGate.evaluate({
          email: input.email,
          fullName: input.fullName,
          token,
          locale,
        })

        if (decision.status === 'reject') {
          throw new RegistrationClosedException(decision.reasonCode)
        }
        if (decision.status === 'wait') {
          throw new RegistrationWaitlistedException(decision.reasonCode)
        }
      }

      const legal = await this.legalSettings.getSettings(trx)
      const termsRequired = legal.requireTerms && Boolean(legal.termsVersion)
      if (termsRequired && input.termsAccepted !== true) {
        throw new TermsAcceptanceRequiredException()
      }

      const mailConfigured = await this.emailVerification.isVerificationRequired()

      const existing = await this.users.findByEmail(input.email, trx)
      if (existing) {
        if (mailConfigured) {
          await this.mail.queue(existing.id, 'duplicate_signup_notice', {}, trx)
          return { status: 'pending_verification' }
        }
        throw new EmailAlreadyRegisteredException()
      }

      const role = isFirstUser ? 'instance_admin' : 'user'
      // ACC-14: the admin's email is verified without a link.
      const requiresEmailVerification = mailConfigured && !isFirstUser
      const user = await this.users.createUser(
        {
          fullName: input.fullName,
          email: input.email,
          password: input.password,
          role,
          locale,
          timezone,
          emailVerifiedAt: requiresEmailVerification ? null : DateTime.now(),
        },
        trx
      )

      if (termsRequired && legal.termsVersion) {
        await this.termsAcceptances.recordAcceptance(user.id, legal.termsVersion, trx)
      }

      // ACC-27: every new user starts with the admin's default assistant
      // profile. DB-only provisioning inside this transaction (DAC-20).
      await this.personalization.getOrProvisionProfile(user.id, trx)

      // K038 (PRV-07): every new user starts with exactly one main
      // conversation, provisioned in this same transaction — a failed
      // registration rolls the conversation (and profile) back with it.
      await this.conversations.getOrProvisionMain(user.id, trx)

      // EXT-13: notify the lifecycle inside this transaction, only for a
      // newly inserted user (never the duplicate-email branch above, and
      // never after a reject/wait decision). Throwing here rolls user
      // creation back. The token goes only to the lifecycle, never to logs.
      await this.registrationLifecycle.complete({
        user,
        trx,
        token,
        locale,
        via: input.via ?? 'dashboard',
      })

      await this.activity.append(
        { userId: user.id, via: input.via ?? 'dashboard' },
        {
          action: 'account.registered',
          params: { role },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      if (requiresEmailVerification) {
        await this.emailVerification.queueVerificationEmail(user.id, trx)
      }

      return { status: 'created', user, requiresEmailVerification }
    })
  }

  async needsTermsReacceptance(
    userId: string
  ): Promise<{ required: boolean; legal: LegalSettings }> {
    const legal = await this.legalSettings.getSettings()
    if (!legal.requireTerms || !legal.termsVersion) {
      return { required: false, legal }
    }

    const accepted = await this.termsAcceptances.hasAcceptedVersion(userId, legal.termsVersion)
    return { required: !accepted, legal }
  }

  /** The current terms, with the change summary in `locale` when it has one. */
  async currentTerms(userId: string, locale: string): Promise<CurrentTerms> {
    const { required, legal } = await this.needsTermsReacceptance(userId)
    const { ar = null, en = null } = legal.changeSummary ?? {}
    return {
      required,
      termsVersion: legal.termsVersion,
      termsUrl: legal.termsUrl,
      privacyUrl: legal.privacyUrl,
      changeSummary: locale === 'ar' ? (ar ?? en) : (en ?? ar),
    }
  }

  async acceptCurrentTerms(actor: Actor): Promise<void> {
    await db.transaction(async (trx) => {
      const legal = await this.legalSettings.getSettings(trx)
      if (!legal.requireTerms || !legal.termsVersion) {
        return
      }

      const accepted = await this.termsAcceptances.hasAcceptedVersion(
        actor.userId,
        legal.termsVersion,
        trx
      )
      if (accepted) {
        return
      }

      await this.termsAcceptances.recordAcceptance(actor.userId, legal.termsVersion, trx)

      await this.activity.append(
        actor,
        {
          action: 'account.terms_accepted',
          params: { termsVersion: legal.termsVersion },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })
  }

  async findById(userId: string): Promise<User | null> {
    return this.users.findById(userId)
  }

  async authenticate(email: string, password: string): Promise<User> {
    const user = await this.users.verifyCredentials(email, password)
    if (user.status === 'suspended') {
      throw new AccountSuspendedException()
    }
    return user
  }

  async updateProfile(actor: Actor, data: UpdateUserProfileData): Promise<User> {
    return db.transaction(async (trx) => {
      const user = await this.users.updateProfile(actor.userId, data, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.profile_updated',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return user
    })
  }
}
