import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'user_keys'

  /**
   * K048 (ENC-20): key rotation mints the successor version as
   * `pending` while the current `active` version keeps serving new
   * writes. The rotation job drains every row onto the pending version,
   * then one transaction retires the old version and activates the new
   * one — so the one-active partial unique index holds at every
   * observable instant, and the superseded key is retired only after
   * the drain completes (rows keep decrypting by their own
   * `user_key_id` throughout, K041 semantics).
   */
  async up() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName} DROP CONSTRAINT user_keys_status_check
    `)
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT user_keys_status_check CHECK (status IN ('active', 'retired', 'pending'))
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName} DROP CONSTRAINT user_keys_status_check
    `)
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT user_keys_status_check CHECK (status IN ('active', 'retired'))
    `)
  }
}
