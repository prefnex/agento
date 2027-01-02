import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ApiSignInService from '#services/account/api_sign_in_service'
import ApiTokenService, { currentDeviceId } from '#services/account/api_token_service'
import BrowserSignInService from '#services/account/browser_sign_in_service'
import type { SignInDeviceMeta } from '#services/account/device_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import { browserSignInExchangeValidator } from '#validators/account/browser_sign_in_validators'
import { reauthValidator } from '#validators/account/password_validators'
import { completeTwoFactorSignInValidator } from '#validators/account/two_factor_validators'
import { loginValidator, signupValidator } from '#validators/user'

function deviceMeta({ request }: HttpContext): SignInDeviceMeta {
  return {
    userAgent: request.header('user-agent') ?? null,
    ip: request.ip() ?? null,
    client: request.header('x-agento-client') ?? null,
  }
}

@inject()
export default class AuthController {
  constructor(
    private signIn: ApiSignInService,
    private browserSignIn: BrowserSignInService,
    private tokens: ApiTokenService,
    private legalSettings: LegalSettingsService
  ) {}

  async signup(ctx: HttpContext) {
    const legal = await this.legalSettings.getSettings()
    const payload = await ctx.request.validateUsing(signupValidator, {
      meta: { requireTerms: Boolean(legal.requireTerms && legal.termsVersion) },
    })
    const result = await this.signIn.signUp(
      {
        fullName: payload.fullName,
        email: payload.email,
        password: payload.password,
        locale: payload.locale ?? (ctx.i18n.locale === 'ar' ? 'ar' : 'en'),
        timezone: payload.timezone,
        ageConfirmed: true,
        termsAccepted: Boolean(payload.termsAccepted),
        token: payload.token ?? null,
        via: 'app',
      },
      deviceMeta(ctx)
    )
    return ctx.serialize(result)
  }

  async login(ctx: HttpContext) {
    const { email, password } = await ctx.request.validateUsing(loginValidator)
    return ctx.serialize(await this.signIn.signIn(email, password, deviceMeta(ctx)))
  }

  async twoFactor(ctx: HttpContext) {
    const { challenge, code } = await ctx.request.validateUsing(completeTwoFactorSignInValidator)
    return ctx.serialize(await this.signIn.completeTwoFactor(challenge, code, deviceMeta(ctx)))
  }

  async browserExchange(ctx: HttpContext) {
    const { code, codeVerifier } = await ctx.request.validateUsing(browserSignInExchangeValidator)
    return ctx.serialize(await this.browserSignIn.exchange(code, codeVerifier, deviceMeta(ctx)))
  }

  async logout({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    await this.tokens.revokeCurrent({ userId: user.id, via: 'app' }, currentDeviceId(user))
    return response.noContent()
  }

  async reauth({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { password } = await request.validateUsing(reauthValidator)
    const user = auth.getUserOrFail()
    await this.signIn.reauthenticate(user.id, currentDeviceId(user), password)
    return response.noContent()
  }
}
