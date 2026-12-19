import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Connector framework (K062, P016, database.md §5): `connections`
 * is one linked external account of one connector service, with its
 * own access level (`read` by default, INT-11), per-link ask-level
 * exception (APR-25, null = user default), lifecycle status, and the
 * scopes the provider actually granted. `connection_permissions`
 * carries the fine-grained INT-14 grants (`read | draft | send |
 * delete ...`, optionally scoped to one resource). This migration
 * also lands the deferred foreign keys the earlier tables already
 * anticipated: `user_secrets.connection_id`,
 * `memories.source_connection_id`, and `task_steps.connection_id`
 * all point at `connections.id ON DELETE SET NULL` (§3/§4/§5 notes).
 * Token rows themselves are wiped by the disconnect cascade through
 * the secrets doorway; the FK only survives a hard connection delete
 * (erase-everything) by detaching what remains.
 */
export default class extends BaseSchema {
  protected tableName = 'connections'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Connector id (gmail | google_calendar | google_drive |
      // facebook | notion today; the registry owns the list).
      table.text('connector').notNullable()
      // The provider-side account id (INT-05 uniqueness anchor).
      table.text('external_account_id').notNullable()
      // User-visible distinguisher between accounts (INT-05).
      table.text('label').notNullable().defaultTo('')
      // read | write (INT-10); new links always start `read` (INT-11).
      table.text('access_level').notNullable().defaultTo('read')
      // APR-25 exception: null = the user's default ask level.
      table.text('ask_level').nullable().defaultTo(null)
      // active | stopped (provider-side failure, INT-23) | revoked
      // (user disconnected, INT-20).
      table.text('status').notNullable().defaultTo('active')
      // Scopes the provider granted at the last successful OAuth.
      table.jsonb('granted_scopes').notNullable().defaultTo(this.raw("'[]'::jsonb"))
      table.timestamp('last_used_at', { useTz: true }).nullable()
      table.timestamp('connected_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      // The same external account twice for one user is refused (INT-05).
      table.unique(
        ['user_id', 'connector', 'external_account_id'],
        'connections_user_connector_account_unique'
      )
      table.index(['user_id', 'status'], 'connections_user_status_idx')
    })

    this.schema.raw(`
      ALTER TABLE connections
        ADD CONSTRAINT connections_levels_check
          CHECK (
            access_level IN ('read', 'write')
            AND status IN ('active', 'stopped', 'revoked')
            AND (ask_level IS NULL OR ask_level IN ('sensitive', 'always'))
          )
    `)

    this.schema.createTable('connection_permissions', (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table
        .uuid('connection_id')
        .notNullable()
        .references('id')
        .inTable('connections')
        .onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // read | draft | send | delete | ... (INT-14, per connector).
      table.text('permission').notNullable()
      // Optional resource scope (a calendar id, a folder id, ...).
      table.text('resource').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['connection_id'], 'connection_permissions_connection_idx')
      table.index(['user_id', 'connection_id'], 'connection_permissions_user_connection_idx')
    })
    // One grant per (connection, permission, resource); a null
    // resource means "the whole connection" and must still dedupe.
    this.schema.raw(`
      CREATE UNIQUE INDEX connection_permissions_grant_unique
        ON connection_permissions (connection_id, permission, (COALESCE(resource, '')))
    `)

    // Deferred FKs (database.md §3/§4/§5): detach on hard delete.
    this.schema.raw(`
      ALTER TABLE user_secrets
        ADD CONSTRAINT user_secrets_connection_fk
        FOREIGN KEY (connection_id) REFERENCES connections (id) ON DELETE SET NULL
    `)
    this.schema.raw(`
      ALTER TABLE memories
        ADD CONSTRAINT memories_source_connection_fk
        FOREIGN KEY (source_connection_id) REFERENCES connections (id) ON DELETE SET NULL
    `)
    this.schema.raw(`
      ALTER TABLE task_steps
        ADD CONSTRAINT task_steps_connection_fk
        FOREIGN KEY (connection_id) REFERENCES connections (id) ON DELETE SET NULL
    `)
  }

  async down() {
    this.schema.raw(`ALTER TABLE task_steps DROP CONSTRAINT task_steps_connection_fk`)
    this.schema.raw(`ALTER TABLE memories DROP CONSTRAINT memories_source_connection_fk`)
    this.schema.raw(`ALTER TABLE user_secrets DROP CONSTRAINT user_secrets_connection_fk`)
    this.schema.dropTable('connection_permissions')
    this.schema.dropTable(this.tableName)
  }
}
