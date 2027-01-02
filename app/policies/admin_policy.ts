import { BasePolicy } from '@adonisjs/bouncer'
import type { AuthorizerUser } from '#contracts/authorizer_user'

/**
 * Instance administration capabilities (IAM-10, IAM-11).
 *
 * Only an active instance admin may manage the instance. Record-level
 * ownership stays with userId-filtered repositories (IAM-12).
 */
export default class AdminPolicy extends BasePolicy {
  manageInstance(user: AuthorizerUser) {
    return user.role === 'instance_admin' && user.status === 'active'
  }

  /** K183: basic account administration (list/add/suspend) — same owner rule. */
  manageAccounts(user: AuthorizerUser) {
    return user.role === 'instance_admin' && user.status === 'active'
  }
}
