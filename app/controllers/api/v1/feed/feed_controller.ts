import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import FeedService from '#services/feed/feed_service'
import FeedItemTransformer, { toFeedItemResource } from '#transformers/feed/feed_item_transformer'
import FeedTransformer, { toFeedResource } from '#transformers/feed/feed_transformer'
import { saveFeedValidator, setFeedStatusValidator } from '#validators/feed/feed_validators'

@inject()
export default class FeedController {
  constructor(private feeds: FeedService) {}

  async show(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const [feed, items, settings] = await Promise.all([
      this.feeds.getFeedForUser(userId),
      this.feeds.listItemsForUser(userId),
      this.feeds.getSettings(),
    ])
    return ctx.serialize({
      feed: feed ? FeedTransformer.transform(toFeedResource(feed)) : null,
      items: FeedItemTransformer.transform(items.map((item) => toFeedItemResource(item))),
      cooldownMinutes: settings.cooldownMinutes,
      minRefreshMinutes: settings.minRefreshMinutes,
    })
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.feeds.saveFeed(actor, await ctx.request.validateUsing(saveFeedValidator))
    return ctx.response.noContent()
  }

  async setStatus(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { status } = await ctx.request.validateUsing(setFeedStatusValidator)
    await this.feeds.setStatus(actor, status)
    return ctx.response.noContent()
  }

  /** New items come later, from a job. */
  async refresh(ctx: HttpContext) {
    await this.feeds.requestManualRefresh(await appActor(ctx))
    return ctx.response.status(202)
  }

  async discuss(ctx: HttpContext) {
    const conversation = await this.feeds.discussItem(await appActor(ctx), ctx.params.id)
    return ctx.serialize({ conversationId: conversation.id })
  }
}
