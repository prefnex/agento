import { BaseSchema } from '@adonisjs/lucid/schema'

/** A deleted provider whose models were used stays hidden, for the usage records (P020 AIM-14). */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('ai_providers', (table) => {
      table.timestamp('deleted_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable('ai_providers', (table) => {
      table.dropColumn('deleted_at')
    })
  }
}
