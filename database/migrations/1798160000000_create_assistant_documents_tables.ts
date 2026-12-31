import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The assistant's SOUL and STYLE (P004 ACC-45, ACC-46). No row means the
 * user never changed that document: its text then follows their presets.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('assistant_documents', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('kind').notNullable()
      table.text('content').notNullable()
      table.text('author').notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.unique(['user_id', 'kind'])
      table.check(`kind IN ('soul', 'style')`, [], 'assistant_documents_kind_check')
      table.check(`author IN ('user', 'assistant')`, [], 'assistant_documents_author_check')
    })
    this.schema.createTable('assistant_document_versions', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('kind').notNullable()
      table.text('content').notNullable()
      // `default`: the text made from the presets, before anyone changed it.
      table.text('author').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.index(['user_id', 'kind', 'id'])
      table.check(`kind IN ('soul', 'style')`, [], 'assistant_document_versions_kind_check')
      table.check(
        `author IN ('user', 'assistant', 'default')`,
        [],
        'assistant_document_versions_author_check'
      )
    })
  }

  async down() {
    this.schema.dropTable('assistant_document_versions')
    this.schema.dropTable('assistant_documents')
  }
}
