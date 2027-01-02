import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import InstanceAdministration from '#contracts/extensions/instance_administration'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import AdminPolicy from '#policies/admin_policy'
import ReauthService from '#services/account/reauth_service'
import InstanceAccountsService from '#services/account/instance_accounts_service'
import { pageMessages } from '#services/i18n/page_messages'
import InstanceAccountTransformer from '#transformers/account/instance_account_transformer'
import { createInstanceAccountValidator } from '#validators/account/instance_account_validators'

/**
 * Admin → Accounts (K183, OSS-08..12, IAM-10/14): the owner's basic
 * account list for this single host — add family accounts (no seat
 * limit), suspend and restore. Instance-admin only (policy here and
 * the admin route gate); every sensitive change requires a fresh
 * re-authentication (IAM-14, 15-minute window) and is activity-
 * logged by the service. The submitted target id comes only from
 * the route param — never a body `ownerId` (IAM-12).
 */
@inject()
export default class InstanceAccountsController {
  constructor(
    private administration: InstanceAdministration,
    private adminExtensions: AdminExtensions,
    private reauth: ReauthService,
    private instanceAccounts: InstanceAccountsService
  ) {}

  private actor(ctx: HttpContext) {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
  }

  async show(ctx: HttpContext) {
    await ctx.bouncer.with(AdminPolicy).authorize('manageAccounts')
    const actor = this.actor(ctx)
    const accounts = await this.administration.listAccounts(actor)
    const pages = await this.adminExtensions.pages(actor)
    return ctx.inertia.render('admin/accounts', {
      ...pageMessages(ctx.i18n, 'admin'),
      accounts: accounts.map((account) => new InstanceAccountTransformer(account).toObject()),
      currentUserId: actor.userId,
      reauthFresh: this.reauth.isFresh(ctx.session.get('reauthenticatedAt')),
      hasPasskeys: await this.instanceAccounts.hasPasskeys(actor.userId),
      extensionPages: pages.map((page) => ({ ...page })),
    })
  }

  async store(ctx: HttpContext) {
    await ctx.bouncer.with(AdminPolicy).authorize('manageAccounts')
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))
    const payload = await ctx.request.validateUsing(createInstanceAccountValidator)
    await this.administration.addAccount(this.actor(ctx), {
      fullName: payload.fullName ?? null,
      email: payload.email,
      password: payload.password,
      locale: payload.locale ?? 'en',
      timezone: payload.timezone ?? 'UTC',
    })
    ctx.session.flash('success', ctx.i18n.t('admin.accounts.added'))
    return ctx.response.redirect().back()
  }

  async suspend(ctx: HttpContext) {
    await ctx.bouncer.with(AdminPolicy).authorize('manageAccounts')
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))
    await this.administration.setAccountSuspended(this.actor(ctx), ctx.params.id, true)
    ctx.session.flash('success', ctx.i18n.t('admin.accounts.suspended'))
    return ctx.response.redirect().back()
  }

  async restore(ctx: HttpContext) {
    await ctx.bouncer.with(AdminPolicy).authorize('manageAccounts')
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))
    await this.administration.setAccountSuspended(this.actor(ctx), ctx.params.id, false)
    ctx.session.flash('success', ctx.i18n.t('admin.accounts.restored'))
    return ctx.response.redirect().back()
  }
}
