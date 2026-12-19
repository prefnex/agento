import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Per-user storage locations (K049 creates the table per
 * database.md §4 so `vault_files.location_id` can reference it;
 * K050 populates and manages the rows — managed/google_drive
 * semantics, default-location rules). `connection_id` is a plain
 * nullable uuid with no FK until the `connections` table lands with
 * R38 (memories/user_secrets precedents).
 */
export default class extends BaseSchema {
  protected tableName = 'storage_locations'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('kind').notNullable().checkIn(['managed', 'google_drive'])
      table.uuid('connection_id').nullable()
      table.boolean('is_default').notNullable().defaultTo(false)
      table.text('status').notNullable().defaultTo('available')
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id'], 'storage_locations_user_id_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT storage_locations_status_check
          CHECK (status IN ('available', 'unavailable'))
    `)
    this.schema.raw(`
      CREATE UNIQUE INDEX storage_locations_one_default_idx
        ON ${this.tableName} (user_id) WHERE is_default
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
