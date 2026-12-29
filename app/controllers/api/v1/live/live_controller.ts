import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import transmit from '@adonisjs/transmit/services/main'
import AccountPolicy from '#policies/account_policy'
import LiveChannelPolicy from '#policies/live_channel_policy'
import { currentDeviceId } from '#services/account/api_token_service'
import LiveSessionService from '#services/live/live_session_service'
import { liveChannelValidator, liveStreamValidator } from '#validators/live/live_validators'

/**
 * The site's live updates for the app (T108 RT-08, T109 API-30): the same
 * Transmit, channel and events, opened with the Bearer token.
 */
@inject()
export default class LiveController {
  constructor(private sessions: LiveSessionService) {}

  async stream(ctx: HttpContext) {
    const { auth, bouncer, request, response } = ctx
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { uid } = await request.validateUsing(liveStreamValidator, { data: request.qs() })
    // The client may be gone by now, and its `close` event with it.
    if (response.response.destroyed) {
      return
    }

    const stream = transmit.createStream({
      uid: this.streamUid(ctx, uid),
      context: ctx,
      request: request.request,
      response: response.response,
      injectResponseHeaders: response.getHeaders(),
    })
    const stop = this.sessions.watch(
      { userId: auth.getUserOrFail().id, deviceId: currentDeviceId(auth.getUserOrFail()) },
      {
        // Through the stream, so a ping never lands inside an event.
        ping: () => stream.push(': ping\n\n'),
        close: () => response.response.destroy(),
      }
    )
    response.response.once('close', stop)
  }

  async subscribe(ctx: HttpContext) {
    const { uid, channel } = await ctx.request.validateUsing(liveChannelValidator)
    await ctx.bouncer.with(LiveChannelPolicy).authorize('listen', channel)
    await transmit.subscribe({ uid: this.streamUid(ctx, uid), channel, context: ctx })
    return ctx.response.noContent()
  }

  async unsubscribe(ctx: HttpContext) {
    const { uid, channel } = await ctx.request.validateUsing(liveChannelValidator)
    await ctx.bouncer.with(LiveChannelPolicy).authorize('listen', channel)
    await transmit.unsubscribe({ uid: this.streamUid(ctx, uid), channel, context: ctx })
    return ctx.response.noContent()
  }

  /**
   * Transmit finds a stream by its uid alone, on any server. With the
   * device in it, a uid seen elsewhere reaches nobody else's stream.
   */
  private streamUid({ auth }: HttpContext, uid: string): string {
    return `${currentDeviceId(auth.getUserOrFail())}:${uid}`
  }
}
