import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The admin's choice of a main and a fallback model per function (P020
 * AIM-11). A function with no row keeps the order of AIM-07.
 */
export default class extends BaseSchema {
  protected tableName = 'ai_function_models'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.text('function').primary()
      table.uuid('model_id').notNullable().references('id').inTable('ai_models').onDelete('CASCADE')
      table
        .uuid('fallback_model_id')
        .nullable()
        .references('id')
        .inTable('ai_models')
        .onDelete('SET NULL')
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
