import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K084 / P002 OVR-52, OVR-53, T500 CH-07: store inbound (user) and
 * outbound (assistant) reactions per message. No FK to `messages` since
 * `messages` is partitioned; deletions clean up reactions in the same
 * transaction (and `user_id` / `conversation_id` cascade on delete).
 */
export default class extends BaseSchema {
  protected tableName = 'message_reactions'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('conversation_id')
        .notNullable()
        .references('id')
        .inTable('conversations')
        .onDelete('CASCADE')
      table.uuid('message_id').notNullable()
      table.timestamp('message_created_at', { useTz: true }).notNullable()
      table.text('actor').notNullable()
      table.text('channel').notNullable()
      table.text('emoji').nullable()
      table.text('custom_emoji_id').nullable()
      table.text('fallback').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.now())
    })

    this.schema.raw(`
      ALTER TABLE message_reactions
      ADD CONSTRAINT message_reactions_actor_check
      CHECK (actor IN ('user', 'assistant'))
    `)

    this.schema.raw(`
      ALTER TABLE message_reactions
      ADD CONSTRAINT message_reactions_one_value_check
      CHECK (
        (emoji IS NOT NULL AND custom_emoji_id IS NULL)
        OR (emoji IS NULL AND custom_emoji_id IS NOT NULL)
      )
    `)

    this.schema.raw(`
      CREATE UNIQUE INDEX message_reactions_unique_idx
      ON message_reactions (message_id, actor, COALESCE(emoji, custom_emoji_id))
    `)

    this.schema.raw(`
      CREATE INDEX message_reactions_user_message_idx
      ON message_reactions (user_id, message_id)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
