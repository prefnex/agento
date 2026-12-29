import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * AIM-09: marks a model the admin added by its ID, so a fetch that does not
 * list it never marks it as missing.
 */
export default class extends BaseSchema {
  protected tableName = 'ai_models'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.boolean('added_manually').notNullable().defaultTo(false)
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('added_manually')
    })
  }
}
