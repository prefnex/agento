import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'user_devices'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('device_label').notNullable()
      table.text('user_agent').nullable()
      table.text('approx_location').nullable()
      table.specificType('last_ip', 'inet').nullable()
      table.timestamp('signed_in_at', { useTz: true }).notNullable()
      table.timestamp('last_seen_at', { useTz: true }).notNullable()
      table.timestamp('revoked_at', { useTz: true }).nullable()

      this.schema.raw(
        `CREATE INDEX user_devices_user_id_active_idx ON ${this.tableName} (user_id) WHERE revoked_at IS NULL`
      )
      this.schema.raw(
        `CREATE INDEX user_devices_revoked_at_last_seen_at_idx ON ${this.tableName} (revoked_at, last_seen_at)`
      )
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
