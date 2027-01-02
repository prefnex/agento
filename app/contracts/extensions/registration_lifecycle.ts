import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ActorVia } from '#services/actor'

/**
 * Stable extension-point contract (EXT-13, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * `RegistrationGate` (EXT-03) decides admission before a user row exists; it
 * has no user id and no transaction, so it cannot bind a newly created
 * account. This contract covers the two moments around that decision:
 *
 * - `isFormAvailable` decides whether the sign-up form may be shown for a
 *   request while ordinary registration is closed. An implementation may
 *   admit a request carrying a valid `token` without opening ordinary
 *   registration; it must return `false` for ordinary requests while the
 *   instance setting is closed, exactly like the standalone default.
 * - `complete` runs inside the account-creation transaction, after the new
 *   user row is inserted and before commit, only when a new user was
 *   inserted. It is never called for a duplicate-email notice or a
 *   rejected/waitlisted registration. Throwing from `complete` rolls back
 *   the user creation.
 *
 * Caller rules: the first account on an empty instance is still admitted as
 * `instance_admin` without consulting `RegistrationGate` (OSS-08, EXT-03);
 * the submitted `token` must never be written to logs or activity params.
 */
export interface RegistrationFormAvailabilityInput {
  token?: string | null
  locale?: string
}

/** The newly inserted account, as a structural shape (no model import). */
export interface RegistrationCreatedUser {
  id: string
  email: string
  role: string
  locale: string
}

export interface RegistrationCompletionInput {
  user: RegistrationCreatedUser
  trx: TransactionClientContract
  token: string | null
  locale: string
  via: ActorVia
}

export default abstract class RegistrationLifecycle {
  abstract isFormAvailable(input: RegistrationFormAvailabilityInput): Promise<boolean>
  abstract complete(input: RegistrationCompletionInput): Promise<void>
}
