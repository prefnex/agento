import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K050 additions the K049 tables anticipated: the two oauth secret
 * ids a Google Drive location resolves its tokens through (plain
 * uuids, no FK — `storage_locations.connection_id` stays plain until
 * R38), a display label, the `disconnected` location status
 * (VLT-16), and the single-file scope + last error on
 * `vault_transfers` so a resumed job can tell exactly which files
 * remain (already-flipped rows are skipped by status).
 */
export default class extends BaseSchema {
  protected tableName = 'storage_locations'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('secret_access_id').nullable()
      table.uuid('secret_refresh_id').nullable()
      table.text('label').nullable()
    })
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT storage_locations_status_check,
        ADD CONSTRAINT storage_locations_status_check
          CHECK (status IN ('available', 'unavailable', 'disconnected'))
    `)

    this.schema.alterTable('vault_transfers', (table) => {
      table.uuid('file_id').nullable().references('id').inTable('vault_files').onDelete('SET NULL')
      table.text('error').nullable()
    })
    this.schema.raw(`
      CREATE INDEX vault_transfers_active_idx
        ON vault_transfers (user_id, status)
        WHERE status IN ('pending', 'running')
    `)
  }

  async down() {
    this.schema.raw(`DROP INDEX vault_transfers_active_idx`)
    this.schema.alterTable('vault_transfers', (table) => {
      table.dropColumn('error')
      table.dropColumn('file_id')
    })
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('label')
      table.dropColumn('secret_refresh_id')
      table.dropColumn('secret_access_id')
    })
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT storage_locations_status_check,
        ADD CONSTRAINT storage_locations_status_check
          CHECK (status IN ('available', 'unavailable'))
    `)
  }
}
