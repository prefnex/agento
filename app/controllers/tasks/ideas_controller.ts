import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import IdeaTransformer, { toIdeaResource } from '#transformers/tasks/idea_transformer'
import { snoozeIdeaValidator } from '#validators/tasks/idea_validators'
import IdeasRefreshRateLimitedException from '#exceptions/tasks/ideas_refresh_rate_limited_exception'
import InvalidIdeaRequestException from '#exceptions/tasks/invalid_idea_request_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import TaskCapExceededException from '#exceptions/tasks/task_cap_exceeded_exception'
import InvalidGoalRequestException from '#exceptions/tasks/invalid_goal_request_exception'
import GoalCategoryDisabledException from '#exceptions/tasks/goal_category_disabled_exception'
import GoalCategoryNotFoundException from '#exceptions/tasks/goal_category_not_found_exception'
import GoalNotFoundException from '#exceptions/tasks/goal_not_found_exception'

/**
 * Typed refusals from the ideas/K052 services (K054-R3): these are
 * user-facing "this idea can no longer be started" outcomes, not
 * error pages — the controller flashes `tasks.ideas.unavailable`
 * and redirects back. Anything else rethrows.
 */
function isUnavailableIdeaError(error: unknown): boolean {
  return (
    error instanceof InvalidIdeaRequestException ||
    error instanceof InvalidTaskPlanException ||
    error instanceof TaskCapExceededException ||
    error instanceof InvalidGoalRequestException ||
    error instanceof GoalCategoryDisabledException ||
    error instanceof GoalCategoryNotFoundException ||
    error instanceof GoalNotFoundException
  )
}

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

  /** Runs one idea write; typed K052/ideas refusals flash unavailable (K054-R3). */
  private async runWrite(ctx: HttpContext, write: () => Promise<unknown>, successKey: string) {
    try {
      await write()
      ctx.session.flash('success', ctx.i18n.t(successKey))
    } catch (error) {
      if (!isUnavailableIdeaError(error)) {
        throw error
      }
      ctx.session.flash('error', ctx.i18n.t('tasks.ideas.unavailable'))
    }
    return ctx.response.redirect().back()
  }

  async start(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    return this.runWrite(
      ctx,
      () => this.ideas.startIdea({ userId: user.id, via: 'dashboard' }, ctx.params.id),
      'tasks.ideas.started'
    )
  }

  async dismiss(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    return this.runWrite(
      ctx,
      () => this.ideas.dismissIdea({ userId: user.id, via: 'dashboard' }, ctx.params.id),
      'tasks.ideas.dismissed'
    )
  }

  async snooze(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(snoozeIdeaValidator)
    return this.runWrite(
      ctx,
      () =>
        this.ideas.snoozeIdea({ userId: user.id, via: 'dashboard' }, ctx.params.id, payload.choice),
      'tasks.ideas.snoozed'
    )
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
