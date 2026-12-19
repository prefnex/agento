import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'task_steps'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      // Partitioned-ready composite PK (DAT-23): `(id, created_at)` from
      // the first migration (database.md §6).
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.uuid('task_id').notNullable().references('id').inTable('tasks').onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.integer('seq').notNullable()
      table.text('kind').notNullable().checkIn(['model', 'tool', 'input', 'approval'])
      table.text('tool_name').nullable()
      table.boolean('sensitive').notNullable().defaultTo(false)
      // Plain uuid with no FK yet: the `connections` table lands in R38,
      // whose migration adds the FK (same sequencing as tasks.goal_id).
      table.uuid('connection_id').nullable()
      table.jsonb('input').nullable()
      table.jsonb('output').nullable()
      table
        .text('status')
        .notNullable()
        .checkIn(['pending', 'executing', 'succeeded', 'failed', 'unknown', 'skipped'])
      // Plain text here: uniqueness/exactly-once lives in task_step_keys
      // (the table is headed for time partitioning, DAT-23).
      table.text('idempotency_key').nullable()
      table.integer('attempt').notNullable().defaultTo(1)
      table.text('error').nullable()

      table.primary(['id', 'created_at'])
      table.index(['task_id', 'seq'], 'task_steps_task_seq_idx')
      table.index(['user_id', 'created_at'], 'task_steps_user_created_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
