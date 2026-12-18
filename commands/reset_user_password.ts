import app from '@adonisjs/core/services/app'
import { BaseCommand, args, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import PasswordResetService from '#services/account/password_reset_service'

/**
 * IAM-06: `node ace user:reset-password <email>` resets a user's password
 * from the CLI (no email/token flow). The password is taken from the
 * `--password` flag or prompted with a hidden (`secure`) prompt and is
 * never printed (SCR-05).
 */
export default class ResetUserPassword extends BaseCommand {
  static commandName = 'user:reset-password'
  static description = 'Reset a user password by email'
  static help = [
    'Resets the password for the account that owns <email> and logs the action.',
    'When --password is omitted, the new password is prompted without echo.',
    'The password must be 8 to 32 characters and is never printed.',
    '',
    '{{ binaryName }} user:reset-password ada@example.com',
    '{{ binaryName }} user:reset-password ada@example.com --password <password>',
  ]

  static options: CommandOptions = {
    // The reset touches the database, so the application (and its Lucid
    // providers) must boot for this command.
    startApp: true,
  }

  @args.string({
    description: 'Email address of the account whose password is reset',
  })
  declare email: string

  @flags.string({
    description: 'New password (8 to 32 characters); prompted securely when omitted',
  })
  declare password: string | undefined

  async run() {
    const email = this.email?.trim()
    if (!email) {
      this.logger.error('The <email> argument is required: node ace user:reset-password <email>')
      this.exitCode = 1
      return
    }

    const password =
      this.password !== undefined && this.password !== ''
        ? this.password
        : await this.prompt.secure('Enter the new password')

    if (!password || password.length < 8 || password.length > 32) {
      this.logger.error('The password must be between 8 and 32 characters')
      this.exitCode = 1
      return
    }

    const passwordReset = await app.container.make(PasswordResetService)
    const updated = await passwordReset.resetPasswordFromCli(email, password)

    if (!updated) {
      this.logger.error(`No user found with email ${email}`)
      this.exitCode = 1
      return
    }

    this.logger.success(`Password updated for ${email}`)
  }
}
