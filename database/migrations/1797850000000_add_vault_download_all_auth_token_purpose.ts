import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K049 download-all (VLT-24): a single-use `auth_tokens` purpose for
 * the temp-zip download link, consumed exactly like the mail-flow
 * tokens (hashed at rest, conditional consume).
 */
export default class extends BaseSchema {
  protected tableName = 'auth_tokens'

  async up() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT auth_tokens_purpose_check
        , ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose IN ('verify_email', 'reset_password', 'change_email', 'reauth', 'vault_download_all'))
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT auth_tokens_purpose_check
        , ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose IN ('verify_email', 'reset_password', 'change_email', 'reauth'))
    `)
  }
}
