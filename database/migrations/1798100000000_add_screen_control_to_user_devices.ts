import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * P026 SCN-01: the user turns screen control on for one device, from that
 * device. The support is what its app last reported about the system.
 */
export default class extends BaseSchema {
  protected tableName = 'user_devices'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.timestamp('screen_control_enabled_at', { useTz: true }).nullable()
      table.text('screen_control_support').nullable()
      this.schema.raw(
        `ALTER TABLE ${this.tableName} ADD CONSTRAINT user_devices_screen_control_support_check CHECK (screen_control_support IN ('ready', 'permission_required', 'unsupported'))`
      )
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumns('screen_control_enabled_at', 'screen_control_support')
    })
  }
}
