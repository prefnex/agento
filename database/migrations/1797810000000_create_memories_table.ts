import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'memories'

  async up() {
    // K043/T201: pgvector lives in the same Postgres (VEC-01). The
    // extension package is an environment prerequisite (K043-Q1): this
    // statement fails loudly when it is unavailable, so a half-installed
    // instance can never silently lose semantic recall.
    this.schema.raw('CREATE EXTENSION IF NOT EXISTS vector')

    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // MEM-03 typed memories.
      table.text('type').notNullable().checkIn(['preference', 'fact', 'commitment', 'person'])
      table.text('content').notNullable()
      // MEM-04 sensitive flag: sensitive saves need confirmation (K044).
      table.boolean('sensitive').notNullable().defaultTo(false)
      table.text('source').notNullable().checkIn(['chat', 'connector', 'dashboard', 'import'])
      // No FK to messages: its PK is composite (id, created_at) for
      // partitioning (DAT-23), the same reason message_dedupe_keys carries
      // a bare message_id. Deleting a message must never delete memory.
      table.uuid('source_message_id').nullable()
      // The connectors `connections` table lands with R38 (INT-22);
      // until then `source_connection_id` is a plain nullable uuid with
      // no FK (task_steps.connection_id / user_secrets.connection_id /
      // K043-R1 precedents). R38's migration adds the FK.
      table.uuid('source_connection_id').nullable()
      // K043 addition beyond database.md §3: null = pending sensitive
      // save awaiting confirmation (K044); recall and saved lists only
      // ever see confirmed rows.
      table.timestamp('confirmed_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id', 'type'], 'memories_user_type_idx')
      table.index(['source_message_id'], 'memories_source_message_idx')
    })

    // VEC-07 keyword half: full-text over the content with the 'simple'
    // configuration (no stemming/stopwords) because memory content mixes
    // Arabic and English — a language-specific config would stem one
    // language wrongly and drop the other.
    this.schema.raw(`
      ALTER TABLE memories
        ADD COLUMN content_tsv tsvector
          GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
    `)
    this.schema.raw('CREATE INDEX memories_content_tsv_idx ON memories USING GIN (content_tsv)')

    this.schema.createTable('memory_embeddings', (table) => {
      table.uuid('memory_id').primary().references('id').inTable('memories').onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // VEC-33: the model that computed the vector; search compares
      // vectors from the same model only.
      table.text('model').notNullable()
      // VEC-32: fixed width 1024 at half precision, no HNSW index — the
      // search is exact over the owner's rows only (VEC-03).
      table.specificType('embedding', 'halfvec(1024)').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id'], 'memory_embeddings_user_id_idx')
    })
  }

  async down() {
    this.schema.dropTable('memory_embeddings')
    this.schema.dropTable(this.tableName)
  }
}
