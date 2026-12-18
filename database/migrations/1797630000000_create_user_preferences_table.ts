import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'user_preferences'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('user_id').primary().references('id').inTable('users').onDelete('CASCADE')
      table.boolean('auto_memory').notNullable().defaultTo(true)
      table.integer('message_retention_days').nullable().defaultTo(null)
      // Null = unset; BG-03 quiet-hours defaults (23:00-07:00) apply at use time (K026-Q2=A).
      table.time('quiet_start').nullable().defaultTo(null)
      table.time('quiet_end').nullable().defaultTo(null)
      table.boolean('reminder_suggestions').notNullable().defaultTo(true)
      table.boolean('voice_replies').notNullable().defaultTo(false)
      table.boolean('ai_signature').notNullable().defaultTo(false)
      table.boolean('require_2fa_override').notNullable().defaultTo(false)
      table
        .text('theme_mode')
        .notNullable()
        .defaultTo('system')
        .checkIn(['light', 'dark', 'system'])
      // Null = admin default; preset name or 'from_avatar' (THM-11). Custom accent is admin-only.
      table.text('theme_accent').nullable().defaultTo(null)
      table
        .text('theme_preset')
        .nullable()
        .defaultTo(null)
        .checkIn(['soft', 'round', 'compact', 'sharp'])
      table.boolean('reduce_transparency').notNullable().defaultTo(false)
      table.boolean('reduce_motion').notNullable().defaultTo(false)
      table
        .text('default_ask_level')
        .notNullable()
        .defaultTo('sensitive')
        .checkIn(['sensitive', 'always'])
      table.text('web_access').notNullable().defaultTo('allowlist').checkIn(['open', 'allowlist'])
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
