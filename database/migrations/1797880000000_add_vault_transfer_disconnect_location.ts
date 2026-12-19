import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K050 follow-up: a transfer created by disconnect move-all stamps
 * the location to mark `disconnected` when the copy completes
 * (VLT-16), and one managed location per user is enforced so the
 * lazy `ensureManagedLocation` create can never race into two rows.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('vault_transfers', (table) => {
      table
        .uuid('disconnect_location_id')
        .nullable()
        .references('id')
        .inTable('storage_locations')
        .onDelete('SET NULL')
    })
    this.schema.raw(`
      CREATE UNIQUE INDEX storage_locations_one_managed_idx
        ON storage_locations (user_id) WHERE kind = 'managed'
    `)
  }

  async down() {
    this.schema.raw(`DROP INDEX storage_locations_one_managed_idx`)
    this.schema.alterTable('vault_transfers', (table) => {
      table.dropColumn('disconnect_location_id')
    })
  }
}
