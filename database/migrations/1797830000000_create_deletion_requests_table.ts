import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'deletion_requests'

  async up() {
    // K046/database.md §8 (P010 FGT-04/06): proof that an erasure
    // happened — scope + ids only, NEVER erased content. The row is
    // append-only in spirit: created `pending` at preview, flipped to
    // `applied` in the erasing transaction (purge_before = applied +
    // 30 days is the FGT-04 hard-delete deadline), then to `purged`
    // by the backup-expiry closer once that deadline passes.
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')

      table
        .text('scope')
        .notNullable()
        .checkIn(['item', 'topic', 'conversation', 'file', 'everything'])

      // Ids only: {memoryIds, messageIds, conversationIds, fileIds} —
      // the exact resolved preview set the confirm executes. No
      // content, labels, or topics text ever lands here (FGT-06).
      table.jsonb('target').notNullable().defaultTo(this.raw("'{}'::jsonb"))

      table
        .text('status')
        .notNullable()
        .defaultTo('pending')
        .checkIn(['pending', 'applied', 'purged'])

      table.timestamp('applied_at', { useTz: true })
      // FGT-04: applied_at + 30 days, set in the erasing transaction.
      table.timestamp('purge_before', { useTz: true })
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id'], 'deletion_requests_user_id_idx')
      table.index(['status', 'purge_before'], 'deletion_requests_status_purge_idx')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
