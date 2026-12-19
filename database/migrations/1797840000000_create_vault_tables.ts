import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The vault tables (K049, database.md §4) with the two additions
 * T202 FS-09/FS-13 force and the K049 task records:
 * `vault_files.backend_id` FK → `storage_backends` (null only while
 * `pending_upload`) and `vault_files.status`
 * (`pending_upload | available`). `media_kind` is the generated
 * column from §4. Embeddings are populated by K051; transfers are
 * used by K050 — both tables are created now so later tasks never
 * renumber the FK graph.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('vault_folders', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('parent_id')
        .nullable()
        .references('id')
        .inTable('vault_folders')
        .onDelete('CASCADE')
      table.text('name').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id', 'parent_id'], 'vault_folders_user_parent_idx')
    })

    this.schema.createTable('vault_files', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('folder_id')
        .nullable()
        .references('id')
        .inTable('vault_folders')
        .onDelete('SET NULL')
      table
        .uuid('backend_id')
        .nullable()
        .references('id')
        .inTable('storage_backends')
        .onDelete('SET NULL')
      table
        .uuid('location_id')
        .nullable()
        .references('id')
        .inTable('storage_locations')
        .onDelete('SET NULL')
      table
        .uuid('user_key_id')
        .notNullable()
        .references('id')
        .inTable('user_keys')
        .onDelete('RESTRICT')
      table.text('name').notNullable()
      table.text('mime_type').notNullable()
      table.bigInteger('size_bytes').notNullable().defaultTo(0)
      table.text('storage_key').notNullable().unique()
      table.binary('wrapped_file_key').notNullable()
      table.binary('summary_encrypted').nullable()
      table.text('origin').notNullable().defaultTo('user')
      table.text('status').notNullable().defaultTo('pending_upload')
      table.timestamp('draft_expires_at', { useTz: true }).nullable()
      table.timestamp('deleted_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })

    this.schema.raw(`
      ALTER TABLE vault_files
        ADD COLUMN media_kind text
          GENERATED ALWAYS AS (
            CASE
              WHEN mime_type LIKE 'image/%' THEN 'image'
              WHEN mime_type LIKE 'video/%' THEN 'video'
              WHEN mime_type LIKE 'audio/%' THEN 'audio'
              WHEN mime_type LIKE 'text/%'
                OR mime_type IN (
                  'application/pdf',
                  'application/msword',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                  'application/vnd.ms-excel',
                  'application/vnd.ms-powerpoint',
                  'application/json',
                  'application/zip'
                )
              THEN 'document'
              ELSE 'other'
            END
          ) STORED
        , ADD CONSTRAINT vault_files_origin_check
            CHECK (origin IN ('user', 'generated', 'draft'))
        , ADD CONSTRAINT vault_files_status_check
            CHECK (status IN ('pending_upload', 'available', 'missing', 'transferring'))
        , ADD CONSTRAINT vault_files_wrapped_key_length_check
            CHECK (octet_length(wrapped_file_key) = 72)
    `)
    this.schema.raw(`
      CREATE INDEX vault_files_user_folder_idx
        ON vault_files (user_id, folder_id) WHERE deleted_at IS NULL
    `)
    this.schema.raw(`
      CREATE INDEX vault_files_deleted_at_idx
        ON vault_files (deleted_at) WHERE deleted_at IS NOT NULL
    `)
    this.schema.raw(`
      CREATE INDEX vault_files_user_media_idx
        ON vault_files (user_id, media_kind) WHERE deleted_at IS NULL
    `)
    this.schema.raw(`
      CREATE INDEX vault_files_user_status_idx
        ON vault_files (user_id, status) WHERE deleted_at IS NULL
    `)
    this.schema.raw(`
      CREATE INDEX vault_files_backend_idx ON vault_files (backend_id)
    `)

    this.schema.createTable('vault_file_embeddings', (table) => {
      table.uuid('file_id').primary().references('id').inTable('vault_files').onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('model').notNullable()
      table.specificType('embedding', 'halfvec(1024)').notNullable()

      table.index(['user_id'], 'vault_file_embeddings_user_id_idx')
    })

    this.schema.createTable('vault_transfers', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('from_location_id')
        .nullable()
        .references('id')
        .inTable('storage_locations')
        .onDelete('SET NULL')
      table
        .uuid('to_location_id')
        .nullable()
        .references('id')
        .inTable('storage_locations')
        .onDelete('SET NULL')
      table.text('status').notNullable().defaultTo('pending')
      table.integer('files_total').notNullable().defaultTo(0)
      table.integer('files_done').notNullable().defaultTo(0)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id'], 'vault_transfers_user_id_idx')
    })

    this.schema.raw(`
      ALTER TABLE vault_transfers
        ADD CONSTRAINT vault_transfers_status_check
          CHECK (status IN ('pending', 'running', 'done', 'failed'))
    `)
  }

  async down() {
    this.schema.dropTable('vault_transfers')
    this.schema.dropTable('vault_file_embeddings')
    this.schema.dropTable('vault_files')
    this.schema.dropTable('vault_folders')
  }
}
