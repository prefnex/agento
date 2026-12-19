import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Spaces (K069, P023 SPC-01/02/04/05, database.md §7.2): a space
 * groups a user's existing things (vault files, side conversations,
 * tasks, goals, reminders, monitors) by reference — `space_items`
 * points at the owner's row, never copies it (SPC-02), so the same
 * item can sit in several spaces. `item_id` carries no FK (it points
 * at several tables); permanent removal of the grouped thing deletes
 * its `space_items` rows in the owner's transaction, and the weekly
 * orphan sweep is the backstop. Deleting a space cascades to its
 * `space_items` only — the grouped things keep existing (SPC-04).
 */
export default class extends BaseSchema {
  protected tableName = 'spaces'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // SPC-01: the grouping's own name + short description (SPC-03 context).
      table.text('name').notNullable()
      table.text('description').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'spaces_user_created_idx')
    })

    this.schema.createTable('space_items', (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('space_id').notNullable().references('id').inTable('spaces').onDelete('CASCADE')
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // conversation | vault_file | task | goal | reminder | monitor (§7.2).
      table.text('item_type').notNullable()
      // Reference only: no FK (§7.2) — the owner service deletes these
      // rows in the same transaction as the permanent removal.
      table.uuid('item_id').notNullable()
      table.timestamp('added_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      // SPC-02: one membership per space; duplicates are idempotent.
      table.unique(['space_id', 'item_type', 'item_id'], 'space_items_space_item_unique')
      table.index(['space_id', 'item_type'], 'space_items_space_type_idx')
      table.index(['item_type', 'item_id'], 'space_items_type_item_idx')
      table.index(['user_id'], 'space_items_user_id_idx')
    })

    this.schema.raw(`
      ALTER TABLE space_items
        ADD CONSTRAINT space_items_item_type_check
        CHECK (item_type IN ('conversation', 'vault_file', 'task', 'goal', 'reminder', 'monitor'))
    `)
  }

  async down() {
    this.schema.dropTable('space_items')
    this.schema.dropTable(this.tableName)
  }
}
