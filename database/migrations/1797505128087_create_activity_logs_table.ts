import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'activity_logs'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.timestamp('occurred_at', { useTz: true }).notNullable()
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('action').notNullable()
      table.text('service').nullable()
      table.text('account_label').nullable()
      table.text('counterparty').nullable()
      table.text('decision_source').notNullable()
      table.text('result').notNullable()
      table.jsonb('params').notNullable().defaultTo('{}')
      table.uuid('approval_id').nullable()
      table.uuid('task_id').nullable()

      table.primary(['id', 'occurred_at'])
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT activity_logs_action_check
          CHECK (action ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$'),
        ADD CONSTRAINT activity_logs_decision_source_check
          CHECK (decision_source IN ('direct', 'standing', 'automatic', 'user')),
        ADD CONSTRAINT activity_logs_result_check
          CHECK (result IN ('success', 'failed', 'rejected', 'expired'))
    `)

    this.schema.raw(`
      CREATE INDEX activity_logs_user_id_occurred_at_idx
        ON ${this.tableName} (user_id, occurred_at DESC)
    `)

    this.schema.raw(`
      CREATE INDEX activity_logs_user_id_service_idx
        ON ${this.tableName} (user_id, service)
    `)

    this.schema.raw(`REVOKE UPDATE, TRUNCATE ON ${this.tableName} FROM CURRENT_USER`)

    this.schema.raw(`
      CREATE OR REPLACE FUNCTION activity_logs_reject_change()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'activity_logs is append-only: % is not allowed', TG_OP;
      END;
      $$
    `)

    this.schema.raw(`
      CREATE TRIGGER activity_logs_reject_update
        BEFORE UPDATE ON ${this.tableName}
        FOR EACH ROW
        EXECUTE FUNCTION activity_logs_reject_change()
    `)

    this.schema.raw(`
      CREATE TRIGGER activity_logs_reject_truncate
        BEFORE TRUNCATE ON ${this.tableName}
        FOR EACH STATEMENT
        EXECUTE FUNCTION activity_logs_reject_change()
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
    this.schema.raw('DROP FUNCTION IF EXISTS activity_logs_reject_change()')
  }
}
