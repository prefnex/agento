import { BaseSchema } from '@adonisjs/lucid/schema'

/** What the service said an approval is about, for its card (P017 APR-13). Null: only the payload is known. */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('approvals', (table) => {
      table.jsonb('preview').nullable()
    })
  }

  async down() {
    this.schema.alterTable('approvals', (table) => {
      table.dropColumn('preview')
    })
  }
}
