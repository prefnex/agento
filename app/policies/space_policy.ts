import { BasePolicy } from '@adonisjs/bouncer'
import type { AuthorizerUser } from '#contracts/authorizer_user'

/**
 * Spaces are the owner's own groupings (K069, SPC-05): every space
 * action requires an active own account. Ownership of the concrete
 * space/item is enforced underneath by the userId-scoped repository
 * and the service's OVR-24 checks (foreign rows read as missing) —
 * the policy never replaces that filter (IAM-11/12).
 */
export default class SpacePolicy extends BasePolicy {
  manageOwnSpaces(user: AuthorizerUser) {
    return user.status !== 'suspended'
  }
}
