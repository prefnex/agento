import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K047-R9: at most one unconsumed token per (user, purpose), enforced
 * by the database so concurrent issue paths cannot mint two — the
 * second writer waits, violates, and its caller falls back to the
 * winner's state. Expired-unconsumed rows are deleted by the issue
 * path before insert (`AuthTokenService.issue`).
 */
export default class extends BaseSchema {
  protected tableName = 'auth_tokens'

  async up() {
    this.schema.raw(`
      CREATE UNIQUE INDEX auth_tokens_one_active_per_user_purpose_idx
        ON ${this.tableName} (user_id, purpose)
        WHERE used_at IS NULL
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS auth_tokens_one_active_per_user_purpose_idx
    `)
  }
}
