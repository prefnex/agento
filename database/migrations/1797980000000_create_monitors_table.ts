import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Monitors (K057, P015 MON-01..06, database.md §7): condition
 * watches the engine checks on a schedule. Postgres is the source
 * of truth — BullMQ delayed jobs are rebuilt from `next_check_at`
 * after any Redis loss (Q-06). `kind = 'digest'` rows are the
 * optional morning digest (MON-05): off means no row. `check_every`
 * is a Postgres interval (the instance floor
 * `monitor_min_check_minutes` is applied by the service at write
 * time). `last_state_text` keeps the last resolved state for the
 * dashboard row (screens §3.7 "last value"); `expiry_asked_at`
 * stamps the MON-03 pre-expiry ask so it is sent exactly once.
 */
export default class extends BaseSchema {
  protected tableName = 'monitors'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // change | price | date | digest (MON-01/05).
      table.enum('kind', ['change', 'price', 'date', 'digest']).notNullable()
      // Per-kind validated condition (service-side): date carries
      // `{targetDate, thresholdDays, label?}`, an optional
      // `action` (MON-04) may ride any alerting kind.
      table.jsonb('condition').notNullable().defaultTo(this.raw("'{}'::jsonb"))
      // Plain uuid until connectors land (R38): no FK yet.
      table.uuid('connection_id').nullable()
      // Reserved for the web source (R41).
      table.text('target_url').nullable()
      table.timestamp('next_check_at', { useTz: true }).nullable()
      // MON-03 end date (instance default 30 days); null on digest rows.
      table.timestamp('ends_at', { useTz: true }).nullable()
      // SHA-256 of the last resolved state text (MON-06 dedupe).
      table.binary('last_state_hash', 32).nullable()
      table.text('last_state_text').nullable()
      // MON-03 ask sent once stamp.
      table.timestamp('expiry_asked_at', { useTz: true }).nullable()
      table
        .uuid('standing_approval_id')
        .nullable()
        .references('id')
        .inTable('standing_approvals')
        .onDelete('SET NULL')
      table.enum('status', ['active', 'expired', 'stopped']).notNullable().defaultTo('active')
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'monitors_user_created_idx')
    })

    // The reconciler/check sweep finds due rows here (database.md §12).
    this.schema.raw(`
      CREATE INDEX monitors_active_next_check_idx
        ON ${this.tableName} (next_check_at) WHERE status = 'active'
    `)
    // One active digest per user: no row = off (MON-05).
    this.schema.raw(`
      CREATE UNIQUE INDEX monitors_one_active_digest_idx
        ON ${this.tableName} (user_id) WHERE kind = 'digest' AND status = 'active'
    `)
    // Postgres interval (goals.report_every precedent).
    this.schema.raw(`
      ALTER TABLE monitors ADD COLUMN check_every interval NOT NULL DEFAULT interval '1 day'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
