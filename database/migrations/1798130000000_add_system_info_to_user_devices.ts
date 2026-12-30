import { BaseSchema } from '@adonisjs/lucid/schema'

/** P026 SCN-06: what the desktop app says about the computer it runs on. */
export default class extends BaseSchema {
  protected tableName = 'user_devices'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('system_info').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('system_info')
    })
  }
}
