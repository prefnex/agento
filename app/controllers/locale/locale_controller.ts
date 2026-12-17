import type { HttpContext } from '@adonisjs/core/http'
import { setLocaleValidator } from '#validators/locale/set_locale_validator'

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365

export default class LocaleController {
  async store({ request, response }: HttpContext) {
    const { locale } = await request.validateUsing(setLocaleValidator)

    response.plainCookie('locale', locale, {
      encode: false,
      path: '/',
      maxAge: ONE_YEAR_IN_SECONDS,
    })

    return response.redirect().back()
  }
}
