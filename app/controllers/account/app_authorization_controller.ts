import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { forgetReturn } from '#middleware/remember_return_middleware'
import AccountPolicy from '#policies/account_policy'
import BrowserSignInService from '#services/account/browser_sign_in_service'
import { pageMessages } from '#services/i18n/page_messages'
import { browserSignInRequestValidator } from '#validators/account/browser_sign_in_validators'

/** The app's own address. It is fixed: a request can't choose another (T109 API-20). */
const APP_CALLBACK = 'agento://auth/callback'
const FLASH_KEY = 'appCallbackUrl'

/** The page where a signed-in user lets the app in (ACC-09). */
@inject()
export default class AppAuthorizationController {
  constructor(private browserSignIn: BrowserSignInService) {}

  async show(ctx: HttpContext) {
    forgetReturn(ctx)
    const user = ctx.auth.getUserOrFail()
    const callbackUrl = ctx.session.flashMessages.get(FLASH_KEY)
    const [invalid, request] = await browserSignInRequestValidator.tryValidate(ctx.request.qs())
    if (invalid) {
      ctx.response.status(422)
    }
    return ctx.inertia.render('auth/authorize_app', {
      ...pageMessages(ctx.i18n, 'auth'),
      email: user.email,
      request,
      callbackUrl: typeof callbackUrl === 'string' ? callbackUrl : null,
    })
  }

  async store(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const request = await ctx.request.validateUsing(browserSignInRequestValidator)
    const code = await this.browserSignIn.approve(
      { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' },
      request.code_challenge,
      ctx.session.get('reauthenticatedAt')
    )
    const callback = new URLSearchParams({ code, state: request.state })
    ctx.session.flash(FLASH_KEY, `${APP_CALLBACK}?${callback}`)
    return ctx.response.redirect().withQs(false).toRoute('app.authorize', {}, { qs: request })
  }
}
