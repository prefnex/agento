import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import type { Actor } from '#services/actor'

/** Authorizes the signed-in owner and returns them as the app's actor (IAM-05). */
export async function appActor({ auth, bouncer }: HttpContext): Promise<Actor> {
  await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
  return { userId: auth.getUserOrFail().id, via: 'app' }
}
