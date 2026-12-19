import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'approval_deliveries'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table
        .uuid('approval_id')
        .notNullable()
        .references('id')
        .inTable('approvals')
        .onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Null = the web copy (OVR-14 always delivers to the website); a
      // channel identity for Telegram (and future channels) copies.
      table
        .uuid('channel_identity_id')
        .nullable()
        .references('id')
        .inTable('channel_identities')
        .onDelete('SET NULL')
      // The external message to edit when the first answer closes the
      // sibling copies (APR-24); filled once the send lands.
      table.text('external_message_id').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['approval_id'], 'approval_deliveries_approval_idx')
      table.index(['user_id', 'created_at'], 'approval_deliveries_user_created_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
