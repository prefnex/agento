import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * File understanding (K051, T304 FIL-22 / T201 VEC-13 / T600 ENC-42):
 * `vault_files.understanding_status` tracks the summary pipeline
 * (`pending | ready | failed`) without touching the K049 byte
 * lifecycle `status` column; `user_preferences.deep_file_search` is
 * the ENC-42 opt-in (default off); `vault_file_embeddings` gains
 * `chunk_index` so one file carries its summary row (-1) plus
 * optional per-chunk rows (0..n) under a composite PK — the K049
 * single-column PK cannot hold both.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('vault_files', (table) => {
      table
        .text('understanding_status')
        .notNullable()
        .defaultTo('pending')
        .checkIn(['pending', 'ready', 'failed'])
    })

    this.schema.alterTable('user_preferences', (table) => {
      table.boolean('deep_file_search').notNullable().defaultTo(false)
    })

    this.schema.alterTable('vault_file_embeddings', (table) => {
      table.integer('chunk_index').notNullable().defaultTo(-1)
    })
    this.schema.raw(`
      ALTER TABLE vault_file_embeddings
        DROP CONSTRAINT vault_file_embeddings_pkey,
        ADD PRIMARY KEY (file_id, chunk_index)
    `)
  }

  async down() {
    // K051 R14: chunk rows cannot survive the single-column PK.
    this.schema.raw(`DELETE FROM vault_file_embeddings WHERE chunk_index >= 0`)
    this.schema.raw(`
      ALTER TABLE vault_file_embeddings
        DROP CONSTRAINT vault_file_embeddings_pkey,
        ADD PRIMARY KEY (file_id)
    `)
    this.schema.alterTable('vault_file_embeddings', (table) => {
      table.dropColumn('chunk_index')
    })
    this.schema.alterTable('user_preferences', (table) => {
      table.dropColumn('deep_file_search')
    })
    this.schema.alterTable('vault_files', (table) => {
      table.dropColumn('understanding_status')
    })
  }
}
