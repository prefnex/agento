import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'instance_settings'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.text('key').primary()
      table.jsonb('value').notNullable()
      table.binary('secret_value_encrypted').nullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
