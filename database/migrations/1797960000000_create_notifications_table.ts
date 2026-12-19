import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'notifications'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // `task.completed` / `task.failed` / `goal.report` … (BG-02/03).
      table.text('kind').notNullable()
      // Ids and short text only (database.md §7): secrets and full
      // step outputs never ride a notification payload.
      table.jsonb('payload').notNullable().defaultTo(this.raw("'{}'::jsonb"))
      // BG-03: urgent rows ignore quiet hours and deliver at once.
      table.boolean('urgent').notNullable().defaultTo(false)
      // MON-06 grouping/dedupe key (task notifications key per task+kind).
      table.text('group_key').nullable()
      table.timestamp('deliver_after', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('delivered_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.primary(['id'])
      table.index(['user_id', 'created_at'], 'notifications_user_created_idx')
    })

    // The delivery sweep finds due rows here (database.md §12).
    this.schema.raw(`
      CREATE INDEX notifications_due_idx
        ON ${this.tableName} (deliver_after) WHERE delivered_at IS NULL
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
