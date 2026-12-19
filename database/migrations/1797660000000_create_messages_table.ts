import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'messages'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('conversation_id')
        .notNullable()
        .references('id')
        .inTable('conversations')
        .onDelete('CASCADE')
      table.text('role').notNullable().checkIn(['user', 'assistant', 'system'])
      table.text('channel').nullable()
      table.text('external_message_id').nullable()
      table.text('input_type').notNullable().checkIn(['text', 'voice', 'file'])
      table.text('content').nullable()
      table.jsonb('attachment_summary').nullable()
      table.jsonb('card').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['conversation_id', 'created_at'], 'messages_conversation_created_idx')
      table.index(['user_id', 'created_at'], 'messages_user_created_idx')
    })

    // Partition-ready composite PK (DAT-23): no unique on (channel, external_message_id) here.
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT messages_pkey PRIMARY KEY (id, created_at)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
