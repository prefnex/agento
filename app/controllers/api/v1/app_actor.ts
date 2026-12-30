import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { currentDeviceId } from '#services/account/api_token_service'
import type { Actor } from '#services/actor'

/** Authorizes the signed-in owner and returns them as the app's actor (IAM-05). */
export async function appActor({
  auth,
  bouncer,
}: HttpContext): Promise<Actor & { deviceId: string }> {
  await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
  const user = auth.getUserOrFail()
  return { userId: user.id, via: 'app', deviceId: currentDeviceId(user) }
}
