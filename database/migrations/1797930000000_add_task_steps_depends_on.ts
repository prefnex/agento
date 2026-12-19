import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'task_steps'

  async up() {
    // Step UUIDs this step depends on (TSK-06): a sensitive step parks
    // without blocking independent branches. `null` keeps the
    // sequential default (the previous step must succeed).
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('depends_on').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('depends_on')
    })
  }
}
