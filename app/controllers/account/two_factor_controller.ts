import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { redirectAfterSignIn } from '#middleware/remember_return_middleware'
import AccountPolicy from '#policies/account_policy'
import AccountService from '#services/account/account_service'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import { pageMessages } from '#services/i18n/page_messages'
import {
  confirmTwoFactorValidator,
  verifyTwoFactorChallengeValidator,
} from '#validators/account/two_factor_validators'

/**
 * The two-step sign-in screen (IAM-08) and the security-settings 2FA
 * endpoints (ACC-08). The pending-secret and one-time display values
 * (setup QR/manual key, recovery codes) ride one redirect through the
 * session flash so they reach the page exactly once; verification and
 * all secret handling stay in `TwoFactorService`.
 */
@inject()
export default class TwoFactorController {
  constructor(
    private twoFactor: TwoFactorService,
    private accounts: AccountService,
    private devices: DeviceService
  ) {}

  async challenge(ctx: HttpContext) {
    const pendingUserId = ctx.session.get('pending2faUserId')
    if (typeof pendingUserId !== 'string' || pendingUserId.length === 0) {
      return ctx.response.redirect().withQs(false).toRoute('session.create')
    }

    return ctx.inertia.render('auth/two_factor', {
      ...pageMessages(ctx.i18n, 'auth'),
    })
  }

  async verify(ctx: HttpContext) {
    const { code } = await ctx.request.validateUsing(verifyTwoFactorChallengeValidator)

    const pendingUserId = ctx.session.get('pending2faUserId')
    if (typeof pendingUserId !== 'string' || pendingUserId.length === 0) {
      return ctx.response.redirect().withQs(false).toRoute('session.create')
    }

    const user = await this.accounts.findById(pendingUserId)
    if (!user) {
      ctx.session.forget('pending2faUserId')
      ctx.session.forget('pending2faExpiresAt')
      return ctx.response.redirect().withQs(false).toRoute('session.create')
    }

    // Throws InvalidTwoFactorCodeException on a mismatch; the handler
    // flashes the translated error and redirects back here.
    await this.twoFactor.verifyChallenge(user.id, code)

    const deviceId = await this.devices.registerSignIn(user.id, {
      userAgent: ctx.request.header('user-agent') ?? null,
      ip: ctx.request.ip() ?? null,
    })

    ctx.session.forget('pending2faUserId')
    ctx.session.forget('pending2faExpiresAt')
    await ctx.auth.use('web').login(user)
    ctx.session.put('deviceId', deviceId)
    // IAM-14: completing sign-in opens the 15-minute re-auth window.
    ctx.session.put('reauthenticatedAt', Date.now())
    return redirectAfterSignIn(ctx)
  }

  async beginSetup(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const actor = { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' as const }
    const setup = await this.twoFactor.beginSetup(actor, ctx.session.get('reauthenticatedAt'))

    ctx.session.put('pendingTotpSecret', setup.encryptedPendingSecret)
    // IAM-14: the pending secret lives only as long as the re-auth window
    // the setup was begun in; the service refuses an expired one.
    ctx.session.put('pendingTotpSecretExpiresAt', Date.now() + 15 * 60_000)
    ctx.session.flash('twoFactorSetup', {
      qrSvg: setup.qrSvg,
      manualSecret: setup.manualSecret,
    })
    return ctx.response.redirect().back()
  }

  async confirmSetup(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const { code } = await ctx.request.validateUsing(confirmTwoFactorValidator)
    const actor = { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' as const }

    const pending = ctx.session.get('pendingTotpSecret')
    const pendingExpiresAt = ctx.session.get('pendingTotpSecretExpiresAt')
    const { recoveryCodes } = await this.twoFactor.confirmSetup(
      actor,
      code,
      typeof pending === 'string' ? pending : null,
      ctx.session.get('reauthenticatedAt'),
      pendingExpiresAt
    )

    ctx.session.forget('pendingTotpSecret')
    ctx.session.forget('pendingTotpSecretExpiresAt')
    ctx.session.flash('twoFactorRecoveryCodes', recoveryCodes)
    ctx.session.flash('success', ctx.i18n.t('settings.security.twoFactorEnabled'))
    return ctx.response.redirect().back()
  }

  async regenerateRecoveryCodes(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const actor = { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' as const }
    const { recoveryCodes } = await this.twoFactor.regenerateRecoveryCodes(
      actor,
      ctx.session.get('reauthenticatedAt')
    )

    ctx.session.flash('twoFactorRecoveryCodes', recoveryCodes)
    ctx.session.flash('success', ctx.i18n.t('settings.security.recoveryCodesRegenerated'))
    return ctx.response.redirect().back()
  }

  async disable(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const actor = { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' as const }
    await this.twoFactor.disable(actor, ctx.session.get('reauthenticatedAt'))

    ctx.session.flash('success', ctx.i18n.t('settings.security.twoFactorDisabled'))
    return ctx.response.redirect().back()
  }
}
