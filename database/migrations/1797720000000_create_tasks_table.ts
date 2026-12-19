import { BaseSchema } from '@adonisjs/lucid/schema'

export const TASK_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'paused',
  'completed',
  'failed',
  'cancelled',
] as const

export default class extends BaseSchema {
  protected tableName = 'tasks'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Plain uuid with no FK yet: the `goals` table lands in R34, whose
      // migration adds the FK (the deferred-FK sequencing K037 used for
      // usage_records.task_id).
      table.uuid('goal_id').nullable()
      table
        .uuid('conversation_id')
        .notNullable()
        .references('id')
        .inTable('conversations')
        .onDelete('CASCADE')
      table.text('title').nullable()
      // The 8 TSK-07 states, exactly (database.md §6).
      table
        .text('status')
        .notNullable()
        .checkIn([...TASK_STATUSES])
      table.text('paused_reason').nullable().checkIn(['user', 'budget', 'connection', 'file'])
      table.jsonb('plan').nullable()
      table.decimal('units_spent', 20, 6).notNullable().defaultTo(0)
      table.timestamp('started_at', { useTz: true }).nullable()
      table.timestamp('finished_at', { useTz: true }).nullable()
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      // Every other user table carries created_at; the run loop's fencing
      // check (QL-13) orders tasks by it, so it lands with the table.
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'tasks_user_created_idx')
      table.index(['conversation_id', 'created_at'], 'tasks_conversation_created_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
