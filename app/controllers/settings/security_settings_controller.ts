import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import CredentialChangeService from '#services/account/credential_change_service'
import PasswordResetService from '#services/account/password_reset_service'
import ReauthService from '#services/account/reauth_service'
import TwoFactorService from '#services/account/two_factor_service'
import DeviceService from '#services/account/device_service'
import PasskeyService from '#services/account/passkey_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import { messagesForLocale, pageMessages } from '#services/i18n/page_messages'
import SecuritySettingsTransformer from '#transformers/settings/security_settings_transformer'
import PasskeyTransformer from '#transformers/account/passkey_transformer'
import UserDeviceTransformer from '#transformers/account/user_device_transformer'
import {
  changeEmailValidator,
  changePasswordValidator,
} from '#validators/account/password_validators'

@inject()
export default class SecuritySettingsController {
  constructor(
    private credentialChange: CredentialChangeService,
    private passwordReset: PasswordResetService,
    private reauth: ReauthService,
    private twoFactor: TwoFactorService,
    private securitySettings: SecuritySettingsService,
    private passkeys: PasskeyService,
    private devices: DeviceService
  ) {}

  async show(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // The re-auth dialog (auth.reauth.*) renders on this page too.
    const messages = {
      pageMessages: {
        ...messagesForLocale(ctx.i18n.locale, 'dashboard'),
        ...messagesForLocale(ctx.i18n.locale, 'settings'),
        ...messagesForLocale(ctx.i18n.locale, 'auth'),
      },
    }

    const user = ctx.auth.getUserOrFail()
    const passkeyRows = await this.passkeys.listForUser(user.id)
    const twoFactorStatus = await this.twoFactor.getStatus(user.id)
    const mandatory = await this.securitySettings.isMandatoryForRole(user.role)

    const setupFlash: unknown = ctx.session.get('twoFactorSetup')
    let setup: { qrSvg: string; manualSecret: string } | null = null
    if (
      setupFlash !== null &&
      typeof setupFlash === 'object' &&
      'qrSvg' in setupFlash &&
      'manualSecret' in setupFlash &&
      typeof setupFlash.qrSvg === 'string' &&
      typeof setupFlash.manualSecret === 'string'
    ) {
      setup = { qrSvg: setupFlash.qrSvg, manualSecret: setupFlash.manualSecret }
    }

    const codesFlash: unknown = ctx.session.get('twoFactorRecoveryCodes')
    let recoveryCodes: string[] | null = null
    if (Array.isArray(codesFlash)) {
      const valid = codesFlash.filter((code): code is string => typeof code === 'string')
      recoveryCodes = valid.length === codesFlash.length ? valid : null
    }

    const sessionDeviceId = ctx.session.get('deviceId')
    const deviceRows = await this.devices.listActiveForUser(user.id)

    const data = new SecuritySettingsTransformer({
      reauthFresh: this.reauth.isFresh(ctx.session.get('reauthenticatedAt')),
      twoFactorEnabled: twoFactorStatus.enabled,
      remainingRecoveryCodes: twoFactorStatus.remainingRecoveryCodes,
      twoFactorMandatory: mandatory,
      twoFactorSetup: setup,
      twoFactorRecoveryCodes: recoveryCodes,
      passkeys: passkeyRows.map((passkey) => new PasskeyTransformer(passkey).toObject()),
      devices: deviceRows.map((device) =>
        new UserDeviceTransformer(
          device,
          typeof sessionDeviceId === 'string' ? sessionDeviceId : null
        ).toObject()
      ),
    }).toObject()

    return ctx.inertia.render('dashboard', {
      ...messages,
      ...data,
      settingsSection: 'security',
    })
  }

  async updatePassword(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14: sensitive credential changes require a fresh (≤15 min)
    // sign-in or re-authentication. Throws `ReauthRequiredException`,
    // handled by the exception handler (flash + redirect back).
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(changePasswordValidator)

    const currentDeviceId = ctx.session.get('deviceId')
    await this.credentialChange.changePassword(
      { userId: user.id, via: 'dashboard' },
      payload.currentPassword,
      payload.password,
      typeof currentDeviceId === 'string' ? currentDeviceId : null
    )

    ctx.session.flash('success', ctx.i18n.t('settings.security.passwordChanged'))
    return ctx.response.redirect().back()
  }

  async requestEmailChange(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // EML-09: without configured mail there is no email-change flow. Answer
    // 404 (like password reset) instead of logging a request that cannot
    // deliver its confirmation link or falsely reporting one sent. The
    // service guards the same condition for direct callers.
    if (!(await this.passwordReset.isAvailable())) {
      if (ctx.request.accepts(['html', 'json', 'application/vnd.api+json']) === 'json') {
        return ctx.response.status(404).send({
          errors: [{ message: ctx.i18n.t('errors.pages.not_found.message') }],
        })
      }
      const page = await ctx.inertia.render('errors/not_found', {
        ...pageMessages(ctx.i18n, 'errors'),
      })
      return ctx.response.status(404).send(page)
    }

    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(changeEmailValidator)

    await this.credentialChange.requestEmailChange(
      { userId: user.id, via: 'dashboard' },
      payload.newEmail
    )

    ctx.session.flash('success', ctx.i18n.t('settings.account.emailChangeRequested'))
    return ctx.response.redirect().back()
  }

  async confirmEmailChange(ctx: HttpContext) {
    const invalid = () => {
      ctx.session.flash('error', ctx.i18n.t('settings.account.emailChangeInvalidLink'))
      if (ctx.auth.user) {
        return ctx.response.redirect().withQs(false).toRoute('settings.account.show')
      }
      return ctx.response.redirect().withQs(false).toRoute('session.create')
    }

    if (!ctx.request.hasValidSignature()) {
      return invalid()
    }

    try {
      await this.credentialChange.confirmEmailChange(ctx.params.token as string)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        return invalid()
      }
      throw error
    }

    ctx.session.flash('success', ctx.i18n.t('settings.account.emailChanged'))
    if (ctx.auth.user) {
      return ctx.response.redirect().withQs(false).toRoute('settings.account.show')
    }
    return ctx.response.redirect().withQs(false).toRoute('session.create')
  }
}
