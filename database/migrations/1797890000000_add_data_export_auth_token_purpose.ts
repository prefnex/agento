import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K047 data export (PRV-05): a single-use `auth_tokens` purpose for
 * the generated archive download, consumed exactly like the mail-flow
 * and K049 download-all tokens (hashed at rest, conditional consume).
 */
export default class extends BaseSchema {
  protected tableName = 'auth_tokens'

  async up() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT auth_tokens_purpose_check
        , ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose IN ('verify_email', 'reset_password', 'change_email', 'reauth', 'vault_download_all', 'data_export'))
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT auth_tokens_purpose_check
        , ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose IN ('verify_email', 'reset_password', 'change_email', 'reauth', 'vault_download_all'))
    `)
  }
}
