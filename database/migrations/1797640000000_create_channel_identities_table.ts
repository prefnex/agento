import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'channel_identities'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('channel').notNullable()
      table.text('external_id').notNullable()
      table.text('display_name').nullable()
      table.boolean('notifications_enabled').notNullable().defaultTo(true)
      table.boolean('approvals_enabled').notNullable().defaultTo(true)
      table.timestamp('linked_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.unique(['channel', 'external_id'], 'channel_identities_channel_external_unique')
      table.index(['user_id'], 'channel_identities_user_id_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
