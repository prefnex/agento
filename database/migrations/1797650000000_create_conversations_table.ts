import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'conversations'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('kind').notNullable().checkIn(['main', 'side', 'channel', 'temporary'])
      table
        .uuid('channel_identity_id')
        .nullable()
        .references('id')
        .inTable('channel_identities')
        .onDelete('SET NULL')
      table.text('title').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('last_message_at', { useTz: true }).nullable()

      table.index(['user_id'], 'conversations_user_id_idx')
    })

    // One main conversation per user, one channel conversation per identity (PRV-07).
    this.schema.raw(`
      CREATE UNIQUE INDEX conversations_one_main_per_user_idx
        ON ${this.tableName} (user_id) WHERE kind = 'main'
    `)
    this.schema.raw(`
      CREATE UNIQUE INDEX conversations_one_channel_per_identity_idx
        ON ${this.tableName} (channel_identity_id) WHERE kind = 'channel'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
