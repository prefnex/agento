import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'usage_records'

  async up() {
    // K039 lands the `tasks` table the K037 migration deferred this FK
    // to. SET NULL on delete: the usage ledger is a cost record and must
    // survive its task.
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT usage_records_task_id_fk
          FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE SET NULL
    `)
  }

  async down() {
    this.schema.raw(`ALTER TABLE ${this.tableName} DROP CONSTRAINT usage_records_task_id_fk`)
  }
}
