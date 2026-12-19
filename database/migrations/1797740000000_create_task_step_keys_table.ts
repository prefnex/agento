import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'task_step_keys'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      // The step idempotency key (AG-14): PK on the key itself, never
      // partitioned (database.md §6) — exactly-once for a step's external
      // call is enforced here, written in the same transaction as the
      // task_steps row.
      table.text('idempotency_key').notNullable()
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.uuid('task_id').notNullable().references('id').inTable('tasks').onDelete('CASCADE')
      // No FK: task_steps is partition-headed with a composite PK, so the
      // reference is by value only (database.md §6, same as approvals).
      table.uuid('task_step_id').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['idempotency_key'])
      table.index(['task_id'], 'task_step_keys_task_idx')
      table.index(['user_id', 'created_at'], 'task_step_keys_user_created_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
