import { BaseSchema } from '@adonisjs/lucid/schema'

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'edited',
  'expired',
  'withdrawn',
] as const

export default class extends BaseSchema {
  protected tableName = 'approvals'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.uuid('task_id').notNullable().references('id').inTable('tasks').onDelete('CASCADE')
      // No FK: task_steps is partition-headed with a composite PK, so the
      // step is read by (task_id, task_step_id) together (database.md §6).
      table.uuid('task_step_id').notNullable()
      table
        .uuid('standing_approval_id')
        .nullable()
        .references('id')
        .inTable('standing_approvals')
        .onDelete('SET NULL')
      table.text('action_type').notNullable()
      // The exact payload version the owner is shown (APR-15).
      table.jsonb('payload').notNullable()
      table.binary('payload_hash').notNullable()
      table.text('target_account').nullable()
      table.text('recipient').nullable()
      table.bigInteger('amount_minor').nullable()
      table.string('currency', 3).nullable()
      table.boolean('reversible').notNullable().defaultTo(false)
      table
        .text('status')
        .notNullable()
        .defaultTo('pending')
        .checkIn([...APPROVAL_STATUSES])
      table.text('decided_via').nullable().checkIn(['dashboard', 'channel'])
      table
        .uuid('decided_channel_identity_id')
        .nullable()
        .references('id')
        .inTable('channel_identities')
        .onDelete('SET NULL')
      // Unanswered requests expire after 24h (TSK-11, database.md §6).
      table
        .timestamp('expires_at', { useTz: true })
        .notNullable()
        .defaultTo(this.raw("now() + interval '24 hours'"))
      table.timestamp('decided_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'status'], 'approvals_user_status_idx')
      table.index(['task_id', 'task_step_id'], 'approvals_task_step_idx')
    })

    // The expiry sweep finds overdue pending rows here (database.md §12).
    this.schema.raw(`
      CREATE INDEX approvals_expires_pending_idx
        ON ${this.tableName} (expires_at) WHERE status = 'pending'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
