import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Assistant ideas (K054, P012 TSK-13, database.md §6): proactive
 * suggestions the assistant earns the right to make, stored until
 * the user starts, dismisses, snoozes or lets them expire. The
 * `proposed_action` jsonb carries `{kind: task|goal|reminder|connect,
 * draft}`; `dedupe_hash` (sha256 of normalized title + action kind)
 * backs the never-re-propose rule, unique per user among open ideas.
 */
export default class extends BaseSchema {
  protected tableName = 'assistant_ideas'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('category').notNullable()
      table.text('title').notNullable()
      table.text('body').notNullable()
      table.jsonb('proposed_action').notNullable()
      // suggested | started | dismissed | snoozed | expired (database.md §6).
      table.text('status').notNullable().defaultTo('suggested')
      table.timestamp('snoozed_until', { useTz: true }).nullable()
      table
        .uuid('started_task_id')
        .nullable()
        .references('id')
        .inTable('tasks')
        .onDelete('SET NULL')
      table
        .uuid('started_goal_id')
        .nullable()
        .references('id')
        .inTable('goals')
        .onDelete('SET NULL')
      table.specificType('dedupe_hash', 'bytea').notNullable()
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT assistant_ideas_status_check
          CHECK (status IN ('suggested', 'started', 'dismissed', 'snoozed', 'expired'))
    `)

    // §12 dashboard index for the ideas page.
    this.schema.raw(
      `CREATE INDEX assistant_ideas_user_status_created_idx ON ${this.tableName} (user_id, status, created_at DESC)`
    )
    // Dedupe backstop: at most one open idea per user per hash (§6).
    this.schema.raw(
      `CREATE UNIQUE INDEX assistant_ideas_open_dedupe_idx ON ${this.tableName} (user_id, dedupe_hash) WHERE status IN ('suggested', 'snoozed')`
    )
  }

  async down() {
    this.schema.raw('DROP INDEX IF EXISTS assistant_ideas_open_dedupe_idx')
    this.schema.raw('DROP INDEX IF EXISTS assistant_ideas_user_status_created_idx')
    this.schema.dropTable(this.tableName)
  }
}
