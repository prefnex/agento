import { BasePolicy } from '@adonisjs/bouncer'
import type { AuthorizerUser } from '#contracts/authorizer_user'

/**
 * Own-account capabilities (IAM-11).
 *
 * A suspended account loses access to its own account area; every other
 * status may manage its own account.
 */
export default class AccountPolicy extends BasePolicy {
  manageOwnAccount(user: AuthorizerUser) {
    return user.status !== 'suspended'
  }
}
