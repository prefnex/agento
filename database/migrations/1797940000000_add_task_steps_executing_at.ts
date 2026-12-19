import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'task_steps'

  async up() {
    // When the current attempt claimed the step (K053-R2): staleness
    // for crashed dispatches measures from the claim, not from the
    // plan-time row creation. Legacy executing rows keep null and
    // fall back to created_at.
    this.schema.alterTable(this.tableName, (table) => {
      table.timestamp('executing_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('executing_at')
    })
  }
}
