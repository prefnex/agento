import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import IdeaTransformer, { toIdeaResource } from '#transformers/tasks/idea_transformer'
import { snoozeIdeaValidator } from '#validators/tasks/idea_validators'
import IdeasRefreshRateLimitedException from '#exceptions/tasks/ideas_refresh_rate_limited_exception'

/**
 * Assistant ideas page (K054, TSK-13): open suggestions as cards
 * with one-tap start (through the K052 planning/goal services),
 * dismiss and snooze. Manual refresh enqueues a generation run,
 * capped at once per hour per user. All writes are owner-scoped
 * through the ideas service; foreign ids 404.
 */
@inject()
export default class IdeasController {
  constructor(private ideas: AssistantIdeasService) {}

  async index(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const ideas = await this.ideas.listOpenForUser(user.id)
    return ctx.inertia.render('tasks/ideas', {
      ideas: ideas.map((idea) => new IdeaTransformer(toIdeaResource(idea)).toObject()),
      ...pageMessages(ctx.i18n, 'tasks'),
    })
  }

  async start(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.ideas.startIdea({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('tasks.ideas.started'))
    return ctx.response.redirect().back()
  }

  async dismiss(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    await this.ideas.dismissIdea({ userId: user.id, via: 'dashboard' }, ctx.params.id)
    ctx.session.flash('success', ctx.i18n.t('tasks.ideas.dismissed'))
    return ctx.response.redirect().back()
  }

  async snooze(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(snoozeIdeaValidator)
    await this.ideas.snoozeIdea(
      { userId: user.id, via: 'dashboard' },
      ctx.params.id,
      payload.choice
    )
    ctx.session.flash('success', ctx.i18n.t('tasks.ideas.snoozed'))
    return ctx.response.redirect().back()
  }

  async refresh(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    try {
      await this.ideas.requestRefresh({ userId: user.id, via: 'dashboard' })
      ctx.session.flash('success', ctx.i18n.t('tasks.ideas.refreshQueued'))
    } catch (error) {
      if (error instanceof IdeasRefreshRateLimitedException) {
        ctx.session.flash('error', ctx.i18n.t('tasks.ideas.refreshRateLimited'))
      } else {
        throw error
      }
    }
    return ctx.response.redirect().back()
  }
}
