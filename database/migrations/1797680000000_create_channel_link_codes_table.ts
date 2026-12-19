import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'channel_link_codes'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('channel').notNullable()
      // Hash only, never the plaintext code (IAM-06, same pattern as
      // `auth_tokens.token_hash`): SHA-256 of the code the dashboard shows.
      table.binary('code_hash').notNullable().unique()
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.timestamp('used_at', { useTz: true }).nullable()

      table.index(['user_id', 'channel'], 'channel_link_codes_user_channel_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
