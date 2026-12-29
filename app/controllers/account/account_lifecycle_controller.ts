import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import ReauthService from '#services/account/reauth_service'
import { pageMessages } from '#services/i18n/page_messages'
import ClosedAccountTransformer from '#transformers/account/closed_account_transformer'
import { pauseAssistantValidator } from '#validators/account/lifecycle_validators'

/**
 * Assistant pause and account closure endpoints (ACC-12, ACC-13):
 * thin controllers — validate, policy-check, delegate to
 * `AccountLifecycleService`. Closure additionally asserts the
 * 15-minute re-authentication window first (IAM-14, K023-Q1); it
 * revokes every device including the current one, so this session is
 * signed out by the auth middleware on its next request (IAM-16).
 */
@inject()
export default class AccountLifecycleController {
  constructor(
    private lifecycle: AccountLifecycleService,
    private reauth: ReauthService
  ) {}

  async pause(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const payload = await ctx.request.validateUsing(pauseAssistantValidator)
    await this.lifecycle.pauseFor(
      { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' },
      payload.duration
    )

    ctx.session.flash('success', ctx.i18n.t('settings.account.lifecycle.paused'))
    return ctx.response.redirect().back()
  }

  async resume(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    await this.lifecycle.resumeAssistant({
      userId: ctx.auth.getUserOrFail().id,
      via: 'dashboard',
    })

    ctx.session.flash('success', ctx.i18n.t('settings.account.lifecycle.resumed'))
    return ctx.response.redirect().back()
  }

  async close(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14 (K023-Q1): closure is the most destructive account action
    // and requires a fresh (≤15 min) sign-in or re-authentication.
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    await this.lifecycle.closeAccount({
      userId: ctx.auth.getUserOrFail().id,
      via: 'dashboard',
    })

    return ctx.response.redirect().back()
  }

  async showClosed(ctx: HttpContext) {
    const user = ctx.auth.getUserOrFail()
    if (user.status !== 'closed') {
      return ctx.response.redirect().withQs(false).toRoute('dashboard')
    }

    const data = new ClosedAccountTransformer({
      closedAt: user.closedAt,
      purgeAfter: user.purgeAfter,
    }).toObject()

    return ctx.inertia.render('account/closed', {
      ...pageMessages(ctx.i18n, 'account'),
      ...data,
    })
  }

  async reopen(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    await this.lifecycle.reopenAccount({
      userId: ctx.auth.getUserOrFail().id,
      via: 'dashboard',
    })

    ctx.session.flash('success', ctx.i18n.t('account.closed.reopened'))
    return ctx.response.redirect().withQs(false).toRoute('dashboard')
  }
}
