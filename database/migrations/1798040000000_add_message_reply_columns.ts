import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K083 / P002 OVR-50, OVR-51, CH-08: add reply link columns to the
 * partitioned `messages` table (no FK on `reply_to_message_id`, matching
 * the `message_dedupe_keys.message_id` pattern) plus a partial index for
 * lookup by `(user_id, channel, external_message_id)`.
 */
export default class extends BaseSchema {
  protected tableName = 'messages'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('reply_to_message_id').nullable()
      table.text('reply_quote').nullable()
    })

    this.schema.raw(`
      CREATE INDEX IF NOT EXISTS messages_user_channel_external_idx
      ON messages (user_id, channel, external_message_id)
      WHERE external_message_id IS NOT NULL
    `)
  }

  async down() {
    this.schema.raw('DROP INDEX IF EXISTS messages_user_channel_external_idx')
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('reply_quote')
      table.dropColumn('reply_to_message_id')
    })
  }
}
