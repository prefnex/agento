import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime, type DurationLike } from 'luxon'
import type { PauseDuration } from '#validators/account/lifecycle_validators'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type User from '#models/user'
import type { UserStatus } from '#contracts/user_status'
import UserRepository from '#repositories/account/user_repository'
import ActivityService from '#services/activity/activity_service'
import DeviceService from '#services/account/device_service'
import MailService from '#services/mail/mail_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import type { Actor } from '#services/actor'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import AccountNotClosedException from '#exceptions/account/account_not_closed_exception'
import AccountClosureExpiredException from '#exceptions/account/account_closure_expired_exception'

export interface AssistantPauseState {
  status: UserStatus
  pausedUntil: DateTime | null
}

/**
 * ACC-13: true only while `status = 'paused'` and (`paused_until` is
 * null or still in the future), so an expired timed pause already
 * reads as resumed before the sweep persists it. Downstream channel,
 * agent, reminder, and monitor services gate their background work on
 * this helper.
 */
export function isAssistantPaused(
  user: AssistantPauseState,
  now: DateTime = DateTime.now()
): boolean {
  if (user.status !== 'paused') {
    return false
  }
  return user.pausedUntil === null || user.pausedUntil > now
}

/** `null` lasts until the user resumes. */
const PAUSE_LENGTHS: Record<PauseDuration, DurationLike | null> = {
  '1h': { hours: 1 },
  '24h': { hours: 24 },
  '7d': { days: 7 },
  'indefinite': null,
}

/**
 * Account lifecycle (ACC-12, ACC-13): temporary assistant pause and
 * account closure with an admin-configurable grace period. Every
 * mutation runs in a transaction with its activity-log entry
 * (DAC-20, P018); closure/reopen emails go through the transactional
 * outbox and carry no secrets (DAC-22, EML-07).
 */
@inject()
export default class AccountLifecycleService {
  constructor(
    private users: UserRepository,
    private activity: ActivityService,
    private devices: DeviceService,
    private mail: MailService,
    private lifecycleSettings: LifecycleSettingsService
  ) {}

  isAssistantPaused(user: AssistantPauseState, now: DateTime = DateTime.now()): boolean {
    return isAssistantPaused(user, now)
  }

  /** ACC-13: pause for one of the offered lengths. */
  async pauseFor(actor: Actor, duration: PauseDuration): Promise<User> {
    const length = PAUSE_LENGTHS[duration]
    return this.pauseAssistant(actor, length ? DateTime.now().plus(length) : null)
  }

  /** ACC-13: pause the assistant until `pausedUntil` (null = until manually resumed). */
  async pauseAssistant(actor: Actor, pausedUntil: DateTime | null): Promise<User> {
    return db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      const updated = await this.users.setAssistantPaused(actor.userId, pausedUntil, trx)
      if (!updated) {
        throw new AccountNotFoundException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.assistant_paused',
          params: {
            pausedUntil: pausedUntil ? pausedUntil.toJSDate().toISOString() : 'indefinite',
          },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return updated
    })
  }

  /** ACC-13: resume a manually paused assistant immediately. */
  async resumeAssistant(actor: Actor): Promise<User> {
    return db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      if (user.status !== 'paused') {
        return user
      }

      const resumed = await this.resumePausedUser(actor, user, 'user', trx)
      return resumed
    })
  }

  /**
   * ACC-13 lazy expiry check: when loading actor state, an expired
   * timed pause is persisted as resumed right away instead of waiting
   * for the maintenance sweep. Returns true when a resume happened.
   */
  async resumeExpiredPause(userId: string, now: DateTime = DateTime.now()): Promise<boolean> {
    const user = await this.users.findById(userId)
    if (!user || user.status !== 'paused' || !user.pausedUntil || user.pausedUntil > now) {
      return false
    }

    let resumed = false
    await db.transaction(async (trx) => {
      const fresh = await this.users.findById(userId, trx)
      if (!fresh || fresh.status !== 'paused' || !fresh.pausedUntil || fresh.pausedUntil > now) {
        return
      }
      await this.resumePausedUser({ userId, via: 'job' }, fresh, 'automatic', trx)
      resumed = true
    })
    return resumed
  }

  /**
   * Loads a user after persisting any expired timed pause (ACC-13
   * lazy check), for callers rendering actor state.
   */
  async loadUserWithExpiredPauseResolved(userId: string): Promise<User | null> {
    await this.resumeExpiredPause(userId)
    return this.users.findById(userId)
  }

  /**
   * ACC-13 sweep behind the 5-minute maintenance job: resumes every
   * user whose timed pause has expired. Returns the resumed count.
   */
  async resumeExpiredPauses(now: DateTime = DateTime.now()): Promise<number> {
    const expired = await this.users.listUsersWithExpiredPause(now)
    let resumed = 0
    for (const user of expired) {
      const didResume = await this.resumeExpiredPause(user.id, now)
      if (didResume) {
        resumed += 1
      }
    }
    return resumed
  }

  /**
   * ACC-12: close the account. The controller asserts the 15-minute
   * re-authentication first (IAM-14, K023-Q1). Sets `purge_after` from
   * the admin-configurable grace period, revokes every device
   * including the current one (IAM-16), logs `account.closed`, and
   * queues the closure notice inside the transaction (EML-07).
   */
  async closeAccount(actor: Actor, now: DateTime = DateTime.now()): Promise<User> {
    const graceDays = await this.lifecycleSettings.getClosureGraceDays()
    const purgeAfter = now.plus({ days: graceDays })

    return db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      const updated = await this.users.setClosed(actor.userId, now, purgeAfter, trx)
      if (!updated) {
        throw new AccountNotFoundException()
      }

      const revokedIds = await this.devices.revokeAllDevices(actor, trx)

      await this.activity.append(
        actor,
        {
          action: 'account.closed',
          params: {
            purgeAfter: purgeAfter.toJSDate().toISOString(),
            deviceCount: revokedIds.length,
          },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(actor.userId, 'account_closed_notice', {}, trx)

      return updated
    })
  }

  /**
   * ACC-12: reopen a closed account while still inside the grace
   * period (`purge_after > now()`), restoring full access with all
   * data intact. Past `purge_after` the reopen is rejected.
   */
  async reopenAccount(actor: Actor, now: DateTime = DateTime.now()): Promise<User> {
    return db.transaction(async (trx) => {
      const user = await this.users.findById(actor.userId, trx)
      if (!user) {
        throw new AccountNotFoundException()
      }

      if (user.status !== 'closed') {
        throw new AccountNotClosedException()
      }

      if (!user.purgeAfter || user.purgeAfter <= now) {
        throw new AccountClosureExpiredException()
      }

      const updated = await this.users.clearClosed(actor.userId, trx)
      if (!updated) {
        throw new AccountNotFoundException()
      }

      await this.activity.append(
        actor,
        {
          action: 'account.reopened',
          params: {},
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      await this.mail.queue(actor.userId, 'account_reopened_notice', {}, trx)

      return updated
    })
  }

  private async resumePausedUser(
    actor: Actor,
    user: User,
    decisionSource: 'user' | 'automatic',
    trx: TransactionClientContract
  ): Promise<User> {
    const resumed = await this.users.clearAssistantPause(user.id, trx)
    if (!resumed) {
      throw new AccountNotFoundException()
    }

    await this.activity.append(
      actor,
      {
        action: 'account.assistant_resumed',
        params: decisionSource === 'automatic' ? { expired: true } : {},
        decisionSource,
        result: 'success',
      },
      trx
    )

    return resumed
  }
}
