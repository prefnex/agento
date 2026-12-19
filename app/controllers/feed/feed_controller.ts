import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import FeedService from '#services/feed/feed_service'
import FeedTransformer, { toFeedResource } from '#transformers/feed/feed_transformer'
import FeedItemTransformer, { toFeedItemResource } from '#transformers/feed/feed_item_transformer'
import { saveFeedValidator, setFeedStatusValidator } from '#validators/feed/feed_validators'
import FeedRefreshRateLimitedException from '#exceptions/feed/feed_refresh_rate_limited_exception'
import InvalidFeedRequestException from '#exceptions/feed/invalid_feed_request_exception'

/**
 * Personal feed page (K058, screens §3.15): the description +
 * sources editor ("الـFeed بتاعك عن:"), manual refresh with
 * cooldown feedback, the item list newest-first, and the
 * "ناقش" discuss action. All writes are owner-scoped through
 * the feed service; foreign item ids 404.
 */
@inject()
export default class FeedController {
  constructor(private feeds: FeedService) {}

  async index(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const [feed, items, settings] = await Promise.all([
      this.feeds.getFeedForUser(user.id),
      this.feeds.listItemsForUser(user.id),
      this.feeds.getSettings(),
    ])
    return ctx.inertia.render('feed/index', {
      feed: feed ? new FeedTransformer(toFeedResource(feed)).toObject() : null,
      items: items.map((item) => new FeedItemTransformer(toFeedItemResource(item)).toObject()),
      cooldownMinutes: settings.cooldownMinutes,
      minRefreshMinutes: settings.minRefreshMinutes,
      ...pageMessages(ctx.i18n, 'feed'),
    })
  }

  async save(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(saveFeedValidator)
    try {
      await this.feeds.saveFeed(
        { userId: user.id, via: 'dashboard' },
        {
          // Blank form fields mean "unchanged" (the page always
          // posts the current editor values back).
          prompt: payload.prompt,
          sourcesText: payload.sourcesText,
          refreshEveryMinutes: payload.refreshEveryMinutes,
          status: payload.status,
        }
      )
      ctx.session.flash('success', ctx.i18n.t('feed.saved'))
    } catch (error) {
      if (error instanceof InvalidFeedRequestException) {
        ctx.session.flash('error', ctx.i18n.t('feed.invalidSource'))
      } else {
        throw error
      }
    }
    return ctx.response.redirect().back()
  }

  async setStatus(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(setFeedStatusValidator)
    try {
      await this.feeds.setStatus({ userId: user.id, via: 'dashboard' }, payload.status)
      ctx.session.flash('success', ctx.i18n.t('feed.saved'))
    } catch (error) {
      if (error instanceof InvalidFeedRequestException) {
        ctx.session.flash('error', ctx.i18n.t('feed.invalidSource'))
      } else {
        throw error
      }
    }
    return ctx.response.redirect().back()
  }

  async refresh(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    try {
      await this.feeds.requestManualRefresh({ userId: user.id, via: 'dashboard' })
      ctx.session.flash('success', ctx.i18n.t('feed.refreshQueued'))
    } catch (error) {
      if (error instanceof FeedRefreshRateLimitedException) {
        ctx.session.flash('error', ctx.i18n.t('feed.refreshRateLimited'))
      } else if (error instanceof InvalidFeedRequestException) {
        ctx.session.flash('error', ctx.i18n.t('feed.invalidSource'))
      } else {
        throw error
      }
    }
    return ctx.response.redirect().back()
  }

  async discuss(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const conversation = await this.feeds.discussItem(
      { userId: user.id, via: 'dashboard' },
      ctx.params.id
    )
    return ctx.response.redirect().withQs(false).toRoute('chats.show', { id: conversation.id })
  }
}
