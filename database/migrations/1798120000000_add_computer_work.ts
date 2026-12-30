import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * P027 WRK-01, T307 CW-01: a session either uses the screen or works with
 * files and commands, and each one has its own switch on the device.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('screen_control_sessions', (table) => {
      table.text('kind').notNullable().defaultTo('screen')
      this.schema.raw(
        `ALTER TABLE screen_control_sessions ADD CONSTRAINT screen_control_sessions_kind_check CHECK (kind IN ('screen', 'work'))`
      )
      table.text('folder').nullable()
    })
    this.schema.alterTable('user_devices', (table) => {
      table.timestamp('work_enabled_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable('user_devices', (table) => {
      table.dropColumn('work_enabled_at')
    })
    this.schema.alterTable('screen_control_sessions', (table) => {
      table.dropColumns('kind', 'folder')
    })
  }
}
