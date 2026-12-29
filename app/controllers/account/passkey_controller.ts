import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { returnPath } from '#middleware/remember_return_middleware'
import AccountPolicy from '#policies/account_policy'
import DeviceService from '#services/account/device_service'
import PasskeyService, { type PasskeyChallengePurpose } from '#services/account/passkey_service'
import type { Actor } from '#services/actor'
import {
  verifyPasskeyAuthenticationValidator,
  verifyPasskeyRegistrationValidator,
} from '#validators/account/passkey_validators'

/**
 * WebAuthn ceremony endpoints (ACC-09, IAM-09). The options/verify pairs
 * speak JSON because the browser WebAuthn APIs (`startRegistration` /
 * `startAuthentication`) consume and produce JSON — page data still
 * flows through Inertia props; delete is a plain Inertia form post.
 */
@inject()
export default class PasskeyController {
  constructor(
    private passkeys: PasskeyService,
    private devices: DeviceService
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' }
  }

  /**
   * Starts a ceremony: mints the random scope the challenge is keyed by
   * and stores it in the session, binding the challenge to this session.
   */
  private newChallengeScope(ctx: HttpContext, purpose: PasskeyChallengePurpose): string {
    const challengeScope = randomUUID()
    ctx.session.put(`passkeyCeremony:${purpose}`, challengeScope)
    return challengeScope
  }

  private ceremonyScope(ctx: HttpContext, purpose: PasskeyChallengePurpose): string {
    const challengeScope = ctx.session.get(`passkeyCeremony:${purpose}`)
    return typeof challengeScope === 'string' ? challengeScope : 'missing'
  }

  async registrationOptions(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const options = await this.passkeys.generateRegistrationOptions(
      this.actor(ctx),
      this.newChallengeScope(ctx, 'registration'),
      ctx.session.get('reauthenticatedAt')
    )
    return ctx.response.json(options)
  }

  async register(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(verifyPasskeyRegistrationValidator)
    const name = payload.name?.trim()
      ? payload.name
      : ctx.i18n.t('settings.security.passkeys.defaultName')
    await this.passkeys.verifyRegistration(
      this.actor(ctx),
      this.ceremonyScope(ctx, 'registration'),
      payload.response,
      name,
      ctx.session.get('reauthenticatedAt')
    )
    return ctx.response.json({ ok: true })
  }

  async authenticationOptions(ctx: HttpContext) {
    const options = await this.passkeys.generateAuthenticationOptions(
      this.newChallengeScope(ctx, 'authentication')
    )
    return ctx.response.json(options)
  }

  async verifyAuthentication(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(verifyPasskeyAuthenticationValidator)
    const user = await this.passkeys.verifyAuthentication(
      this.ceremonyScope(ctx, 'authentication'),
      payload.response
    )

    const deviceId = await this.devices.registerSignIn(user.id, {
      userAgent: ctx.request.header('user-agent') ?? null,
      ip: ctx.request.ip() ?? null,
    })

    // Mirror SessionController.store: a Passkey sign-in is a complete
    // sign-in (ACC-09) — clear any TOTP pending window (IAM-08) and open
    // the 15-minute re-auth window (IAM-14).
    ctx.session.regenerate()
    ctx.session.forget('pending2faUserId')
    ctx.session.forget('pending2faExpiresAt')
    await ctx.auth.use('web').login(user)
    ctx.session.put('deviceId', deviceId)
    ctx.session.put('reauthenticatedAt', Date.now())
    return ctx.response.json({ ok: true, returnTo: returnPath(ctx) })
  }

  async reauthOptions(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const options = await this.passkeys.generateReauthOptions(
      this.actor(ctx),
      this.newChallengeScope(ctx, 'reauth')
    )
    return ctx.response.json(options)
  }

  async verifyReauth(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(verifyPasskeyAuthenticationValidator)
    const timestamp = await this.passkeys.verifyReauthAssertion(
      this.actor(ctx),
      this.ceremonyScope(ctx, 'reauth'),
      payload.response
    )
    ctx.session.put('reauthenticatedAt', timestamp)
    return ctx.response.json({ ok: true })
  }

  async destroy(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.passkeys.deletePasskey(
      this.actor(ctx),
      ctx.params.id,
      ctx.session.get('reauthenticatedAt')
    )
    ctx.session.flash('success', ctx.i18n.t('settings.security.passkeyRemoved'))
    return ctx.response.redirect().back()
  }
}
