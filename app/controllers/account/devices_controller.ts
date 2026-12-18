import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import DeviceService from '#services/account/device_service'
import ReauthService from '#services/account/reauth_service'
import type { Actor } from '#services/actor'

/**
 * Device sign-out endpoints (ACC-15, IAM-16): signing out a device
 * revokes it immediately — its next request is sent back to sign in.
 * Like the other sensitive security-settings actions, both endpoints
 * require the fresh (≤15 min) re-authentication window (IAM-14);
 * the policy scopes everything to the signed-in account (IAM-11/IAM-12).
 */
@inject()
export default class DevicesController {
  constructor(
    private devices: DeviceService,
    private reauth: ReauthService
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' }
  }

  private currentDeviceId(ctx: HttpContext): string | null {
    const deviceId = ctx.session.get('deviceId')
    return typeof deviceId === 'string' ? deviceId : null
  }

  async destroy(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14: mirrors SecuritySettingsController.updatePassword — throws
    // `ReauthRequiredException`, handled by the exception handler
    // (flash + redirect back).
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    await this.devices.revokeDevice(this.actor(ctx), ctx.params.id, this.currentDeviceId(ctx))
    ctx.session.flash('success', ctx.i18n.t('settings.security.deviceRevoked'))
    return ctx.response.redirect().back()
  }

  async revokeOthers(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14: mirrors SecuritySettingsController.updatePassword — throws
    // `ReauthRequiredException`, handled by the exception handler
    // (flash + redirect back).
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    await this.devices.revokeOtherDevices(this.actor(ctx), this.currentDeviceId(ctx))
    ctx.session.flash('success', ctx.i18n.t('settings.security.otherDevicesRevoked'))
    return ctx.response.redirect().back()
  }
}
