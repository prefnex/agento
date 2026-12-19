import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Personal Feed (K058, P015 MON-07, database.md §7.1): one feed
 * row per user carrying the interest description (`prompt`), the
 * user-chosen source URLs (`sources` jsonb of `{url, label?}` —
 * K058-Q1=C), and the refresh schedule. Postgres is the source
 * of truth — BullMQ delayed refresh jobs are rebuilt from
 * `next_refresh_at` by the reconciler after any Redis loss
 * (Q-04/Q-06 pattern, K055/K057). Items are summaries only,
 * deduped by a hash of the cleaned source URL, and purged past
 * the instance `feed_retention_days` except discussed ones.
 */
export default class extends BaseSchema {
  protected tableName = 'feeds'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // The user's interest description (MON-07 prompt).
      table.text('prompt').notNullable().defaultTo('')
      // User-supplied sources: `[{url, label?}]` (K058-Q1 = C).
      table.jsonb('sources').notNullable().defaultTo(this.raw("'[]'::jsonb"))
      table.enum('status', ['active', 'paused']).notNullable().defaultTo('active')
      table.timestamp('last_refreshed_at', { useTz: true }).nullable()
      table.timestamp('next_refresh_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['user_id'])
    })

    // Postgres interval (monitors.check_every precedent).
    this.schema.raw(`
      ALTER TABLE feeds ADD COLUMN refresh_every interval NOT NULL DEFAULT interval '1 day'
    `)

    this.schema.createTable('feed_items', (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Summary only — the full fetched page is never stored (§7.1).
      table.text('title').notNullable()
      table.text('summary').notNullable().defaultTo('')
      table.text('source_name').notNullable()
      table.text('source_url').notNullable()
      table.text('image_url').nullable()
      // SHA-256 of the cleaned source URL (§7.1 dedupe rule).
      table.binary('dedupe_hash', 32).notNullable()
      table
        .uuid('discussed_conversation_id')
        .nullable()
        .references('id')
        .inTable('conversations')
        .onDelete('SET NULL')
      table.timestamp('published_at', { useTz: true }).nullable()
      table.timestamp('fetched_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.unique(['user_id', 'dedupe_hash'], 'feed_items_user_dedupe_unique')
      table.index(['user_id', 'published_at'], 'feed_items_user_published_idx')
    })

    // The reconciler finds due feeds here (§7.1/Q-04).
    this.schema.raw(`
      CREATE INDEX feeds_active_next_refresh_idx
        ON feeds (next_refresh_at) WHERE status = 'active'
    `)
    // The retention purge sweeps old undiscussed items (§7.1).
    this.schema.raw(`
      CREATE INDEX feed_items_retention_idx
        ON feed_items (fetched_at) WHERE discussed_conversation_id IS NULL
    `)
  }

  async down() {
    this.schema.dropTable('feed_items')
    this.schema.dropTable(this.tableName)
  }
}
