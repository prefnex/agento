import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'memory_imports'

  async up() {
    // K045/database.md §3 (MEM-09): the pasted raw text is NEVER stored
    // here — only the structured typed candidates the classifier
    // produced in-memory. The row (candidates included) is wiped by
    // the sweeper once `expires_at` (created + 24h) passes.
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // [{type, content, sensitive}] — MEM-03 types, MEM-04 sensitive
      // flags. Wiped (set to []) the moment the import is saved or
      // cancelled, and deleted with the row at expiry.
      table.jsonb('candidates').notNullable().defaultTo(this.raw("'[]'::jsonb"))
      table
        .text('status')
        .notNullable()
        .defaultTo('review')
        .checkIn(['review', 'saved', 'cancelled'])
      table.integer('saved_count').notNullable().defaultTo(0)
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id'], 'memory_imports_user_id_idx')
      table.index(['expires_at'], 'memory_imports_expires_at_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
