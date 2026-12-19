import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'message_dedupe_keys'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.text('channel').notNullable()
      // Telegram message ids are unique per chat, not globally (CH-11), so
      // the dedupe PK must include the chat: (channel, external_chat_id,
      // external_message_id). Callback rows store their `callback_query.id`
      // in `external_message_id` (globally unique) and the originating
      // chat id here (empty for inline-mode callbacks).
      table.text('external_chat_id').notNullable()
      table.text('external_message_id').notNullable()
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('conversation_id')
        .notNullable()
        .references('id')
        .inTable('conversations')
        .onDelete('CASCADE')
      // No FK: `messages` is headed for time partitioning (DAT-23, database.md section 3).
      table.uuid('message_id').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['conversation_id'], 'message_dedupe_keys_conversation_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT message_dedupe_keys_pkey PRIMARY KEY (channel, external_chat_id, external_message_id)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
