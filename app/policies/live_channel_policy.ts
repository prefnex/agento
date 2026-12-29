import { BasePolicy } from '@adonisjs/bouncer'
import type { AuthorizerUser } from '#contracts/authorizer_user'
import { liveChannelForUser } from '#contracts/live_updates'

/** The only live channel is the user's own (T108 RT-02). */
export default class LiveChannelPolicy extends BasePolicy {
  listen(user: AuthorizerUser, channel: string) {
    return channel === liveChannelForUser(user.id)
  }
}
