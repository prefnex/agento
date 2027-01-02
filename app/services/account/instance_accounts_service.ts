import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import RegistrationLifecycle from '#contracts/extensions/registration_lifecycle'
import UserRepository from '#repositories/account/user_repository'
import PasskeyRepository from '#repositories/account/passkey_repository'
import ActivityService from '#services/activity/activity_service'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'
import PersonalizationService from '#services/personalization/personalization_service'
import type { Actor } from '#services/actor'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import InvalidAccountTransitionException from '#exceptions/account/invalid_account_transition_exception'

export interface InstanceAccountResource {
  id: string
  fullName: string | null
  email: string
  role: string
  status: string
  createdAt: string
}

export interface AddInstanceAccountInput {
  fullName: string | null
  email: string
  password: string
  locale: 'ar' | 'en'
  timezone: string
}

function toResource(user: {
  id: string
  fullName: string | null
  email: string
  role: string
  status: string
  createdAt: DateTime
}): InstanceAccountResource {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt.toISO() ?? user.createdAt.toJSDate().toISOString(),
  }
}

/**
 * Instance-admin account administration on a single host (K183,
 * OSS-08..12, IAM-10/14): the owner lists accounts, adds family
 * accounts and suspends/restores them. There is deliberately no
 * seat limit — `addAccount` never counts users. Sensitive changes
 * are gated by re-authentication in the controller (IAM-14);
 * suspension also revokes every device of the target so a live
 * session cannot continue (IAM-16). Every change is activity-logged
 * against the acting admin (LOG-01..03); the target is referenced
 * by id only.
 */
@inject()
export default class InstanceAccountsService {
  constructor(
    private users: UserRepository,
    private personalization: PersonalizationService,
    private conversations: ConversationService,
    private activity: ActivityService,
    private devices: DeviceService,
    private registrationLifecycle: RegistrationLifecycle,
    private passkeys: PasskeyRepository
  ) {}

  /** Whether the actor has passkeys, for the re-auth dialog (IAM-14). */
  async hasPasskeys(userId: string): Promise<boolean> {
    const rows = await this.passkeys.listByUserId(userId)
    return rows.length > 0
  }

  async listAccounts(): Promise<InstanceAccountResource[]> {
    const users = await this.users.listAllForAdmin()
    return users.map(toResource)
  }

  /**
   * Adds one account directly, bypassing the public registration
   * gate (the owner is the authority here, OSS-08). No hard-coded
   * seat cap is consulted (OSS-01). The account starts verified,
   * with the default assistant profile and main conversation the
   * public registration provisions (ACC-27, K038), and the
   * registration lifecycle is notified inside the transaction.
   */
  async addAccount(actor: Actor, input: AddInstanceAccountInput): Promise<InstanceAccountResource> {
    const email = input.email.trim().toLowerCase()
    return db.transaction(async (trx) => {
      const existing = await this.users.findByEmail(email, trx)
      if (existing) {
        throw new EmailAlreadyRegisteredException()
      }
      const user = await this.users.createUser(
        {
          fullName: input.fullName,
          email,
          password: input.password,
          role: 'user',
          locale: input.locale,
          timezone: input.timezone,
          emailVerifiedAt: DateTime.now(),
        },
        trx
      )
      await this.personalization.getOrProvisionProfile(user.id, trx)
      await this.conversations.getOrProvisionMain(user.id, trx)
      await this.registrationLifecycle.complete({
        user: { id: user.id, email: user.email, role: user.role, locale: user.locale },
        trx,
        token: null,
        locale: input.locale,
        via: actor.via,
      })
      await this.activity.append(
        actor,
        {
          action: 'admin.account_added',
          service: 'account',
          decisionSource: 'instance_admin',
          result: 'success',
          params: { targetId: user.id, role: user.role },
        },
        trx
      )
      return toResource(user)
    })
  }

  /**
   * Suspends or restores one account. Guards: the target must exist
   * (404, not a silent no-op); an admin cannot suspend themselves;
   * a closed account cannot be suspended/restored here; and the
   * last active instance admin cannot be suspended, so the host is
   * never left without an owner. Suspension revokes all of the
   * target's devices in the same transaction (IAM-16).
   */
  async setSuspended(
    actor: Actor,
    targetId: string,
    suspended: boolean
  ): Promise<InstanceAccountResource> {
    return db.transaction(async (trx) => {
      const target = await this.users.findById(targetId, trx)
      if (!target) {
        throw new AccountNotFoundException()
      }
      if (suspended && target.id === actor.userId) {
        throw new InvalidAccountTransitionException('You cannot suspend your own account.')
      }
      if (target.status === 'closed') {
        throw new InvalidAccountTransitionException('A closed account cannot be suspended.')
      }
      if (
        suspended &&
        target.status !== 'suspended' &&
        target.role === 'instance_admin' &&
        target.status === 'active' &&
        (await this.users.countActiveInstanceAdmins(trx)) <= 1
      ) {
        throw new InvalidAccountTransitionException(
          'The last active instance admin cannot be suspended.'
        )
      }
      const already = suspended ? target.status === 'suspended' : target.status !== 'suspended'
      if (!already) {
        const updated = await this.users.setSuspended(target.id, suspended, trx)
        if (!updated) {
          throw new AccountNotFoundException()
        }
        if (suspended) {
          await this.devices.revokeAllDevices({ userId: target.id, via: actor.via }, trx)
        }
        await this.activity.append(
          actor,
          {
            action: suspended ? 'admin.account_suspended' : 'admin.account_restored',
            service: 'account',
            decisionSource: 'instance_admin',
            result: 'success',
            params: { targetId: target.id },
          },
          trx
        )
        return toResource(updated)
      }
      return toResource(target)
    })
  }
}
