import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Reminders (K055, P014 SCH-01..03/07, database.md §7): the table
 * is the source of truth for schedules — BullMQ delayed jobs are
 * rebuilt from `next_fire_at` after any Redis loss (Q-06). `kind`
 * is `self` here; `third_party` rows land in K056 (approval at
 * schedule time, SCH-05), so `approval_id` stays null in this
 * task. `recurrence` holds the RRULE text (null = one-shot) and
 * `timezone` is the zone every occurrence is computed in.
 */
export default class extends BaseSchema {
  protected tableName = 'reminders'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Origin conversation (the chat the reminder was set in /
      // fires into); null for dashboard-created reminders.
      table
        .uuid('conversation_id')
        .nullable()
        .references('id')
        .inTable('conversations')
        .onDelete('SET NULL')
      table.enum('kind', ['self', 'third_party']).notNullable().defaultTo('self')
      table.text('body').notNullable()
      // RRULE text (`RRULE:FREQ=...`); null = one-shot (SCH-02).
      table.text('recurrence').nullable()
      table.text('timezone').notNullable()
      table.timestamp('next_fire_at', { useTz: true }).nullable()
      // SCH-02 snooze: defers the current occurrence exactly once.
      table.timestamp('snoozed_until', { useTz: true }).nullable()
      // SCH-05 third-party approval; unused (null) until K056.
      table
        .uuid('approval_id')
        .nullable()
        .references('id')
        .inTable('approvals')
        .onDelete('SET NULL')
      table.enum('status', ['active', 'done', 'cancelled']).notNullable().defaultTo('active')
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'reminders_user_created_idx')
    })

    // The reconciler sweep finds active schedules here (§12).
    this.schema.raw(`
      CREATE INDEX reminders_active_next_fire_idx
        ON ${this.tableName} (next_fire_at) WHERE status = 'active'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
