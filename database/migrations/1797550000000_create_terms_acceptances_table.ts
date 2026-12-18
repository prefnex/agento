import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'terms_acceptances'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('terms_version').notNullable()
      table.timestamp('accepted_at', { useTz: true }).notNullable()

      table.index(['user_id', 'terms_version'], 'terms_acceptances_user_id_version_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
