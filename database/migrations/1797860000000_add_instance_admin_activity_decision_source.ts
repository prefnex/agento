import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K049-R12: support-open entries are decided by an instance admin,
 * not by a direct user action — widen the decision_source CHECK
 * (plain text column, no enum type) with the new value.
 */
export default class extends BaseSchema {
  protected tableName = 'activity_logs'

  async up() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT activity_logs_decision_source_check
        , ADD CONSTRAINT activity_logs_decision_source_check
            CHECK (decision_source IN ('direct', 'standing', 'automatic', 'user', 'instance_admin'))
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT activity_logs_decision_source_check
        , ADD CONSTRAINT activity_logs_decision_source_check
            CHECK (decision_source IN ('direct', 'standing', 'automatic', 'user'))
    `)
  }
}
