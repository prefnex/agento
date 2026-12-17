import { defineConfig } from '@adonisjs/mail'
import { JSONTransport } from '@adonisjs/mail/transports/json'
import type { InferMailers } from '@adonisjs/mail/types'

/**
 * Base configuration for `@adonisjs/mail` (T502 EML-01, EML-09, EML-11).
 *
 * Actual system emails are sent through `MailService`, which resolves live
 * mail settings from `MailSettingsService` (environment overrides or
 * `instance_settings`) per send without a restart. Keeping a zero-dependency
 * `json` default mailer here allows `MailProvider` to boot cleanly even when
 * no mail settings are configured yet (EML-09) and powers `mail.fake()` in
 * tests.
 */
const mailConfig = defineConfig({
  default: 'json',
  mailers: {
    json: () => new JSONTransport(),
  },
})

export default mailConfig

declare module '@adonisjs/mail/types' {
  export interface MailersList extends InferMailers<typeof mailConfig> {}
}
