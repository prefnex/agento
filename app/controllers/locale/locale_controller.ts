import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import { setLocaleValidator } from '#validators/locale/set_locale_validator'

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365

@inject()
export default class LocaleController {
  constructor(private accountService: AccountService) {}

  async store({ auth, request, response }: HttpContext) {
    const { locale } = await request.validateUsing(setLocaleValidator)

    // Signed-in users: persist to the account locale (same path as
    // Settings → Account) so silent_auth does not override the switch
    // with the stored value on the next request. Guests: cookie only.
    if (auth.user) {
      await this.accountService.updateProfile(
        { userId: auth.user.id, via: 'dashboard' },
        { locale }
      )
    }

    response.plainCookie('locale', locale, {
      encode: false,
      path: '/',
      maxAge: ONE_YEAR_IN_SECONDS,
    })

    return response.redirect().back()
  }
}
