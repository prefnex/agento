import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'recovery_codes'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.binary('code_hash').notNullable()
      table.timestamp('used_at', { useTz: true }).nullable()

      table.index(['user_id', 'used_at'], 'recovery_codes_user_id_used_at_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
