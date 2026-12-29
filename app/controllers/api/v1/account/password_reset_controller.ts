import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import PasswordResetService from '#services/account/password_reset_service'
import { forgotPasswordValidator } from '#validators/account/password_validators'

@inject()
export default class PasswordResetController {
  constructor(private passwordReset: PasswordResetService) {}

  /** ACC-07: the same answer whether or not the email has an account. */
  async store({ request, response }: HttpContext) {
    await this.passwordReset.assertAvailable()
    const { email } = await request.validateUsing(forgotPasswordValidator)
    await this.passwordReset.requestReset(email)
    return response.noContent()
  }
}
