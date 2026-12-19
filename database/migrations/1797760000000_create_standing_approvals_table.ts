import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'standing_approvals'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // One action type only (APR-21): the narrow standing pre-approval.
      table.text('action_type').notNullable()
      table.text('counterparty').nullable()
      table.bigInteger('amount_cap_minor').nullable()
      table.string('currency', 3).nullable()
      // Window constraints (APR-21): { weekdays?, hoursStart?, hoursEnd?,
      // timezone? } — weekday numbers are ISO (1=Mon..7=Sun), hours are
      // local "HH:MM" times; see ApprovalService's constraint matcher.
      table.jsonb('constraints').nullable()
      table
        .timestamp('expires_at', { useTz: true })
        .notNullable()
        .defaultTo(this.raw("now() + interval '30 days'"))
      table.timestamp('revoked_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'standing_approvals_user_created_idx')
    })

    // APR-22: money pre-approvals always carry a cap (database.md §6).
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT standing_approvals_payment_cap_check
        CHECK (action_type <> 'payment' OR amount_cap_minor IS NOT NULL)
    `)
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT standing_approvals_amount_cap_nonnegative_check
        CHECK (amount_cap_minor IS NULL OR amount_cap_minor >= 0)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
