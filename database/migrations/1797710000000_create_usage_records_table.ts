import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'usage_records'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      // Partitioned-ready composite PK (DAT-23): `(id, created_at)` from the
      // first migration so a later monthly split needs no key rebuild.
      table.uuid('id').notNullable().defaultTo(this.raw('uuidv7()'))
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Plain uuid with no FK yet: the `tasks` table lands in K039, whose
      // migration adds the FK. Usage rows must exist before tasks do.
      table.uuid('task_id').nullable()
      table.uuid('model_id').notNullable().references('id').inTable('ai_models')
      table.text('kind').notNullable()
      table.integer('input_tokens').notNullable().defaultTo(0)
      table.integer('output_tokens').notNullable().defaultTo(0)
      table.integer('cached_tokens').notNullable().defaultTo(0)
      table.decimal('audio_seconds', 20, 3).nullable()
      // True provider cost only (EXT-02); Cloud conversion to units and
      // balance deduction happen Cloud-side (database.md §8).
      table.decimal('provider_cost_usd', 20, 6).notNullable().defaultTo(0)
      table.boolean('via_byok').notNullable().defaultTo(false)
      table.boolean('fallback_used').notNullable().defaultTo(false)

      table.primary(['id', 'created_at'])
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT usage_records_kind_check
          CHECK (
            kind IN (
              'chat', 'embedding', 'transcribe', 'speech', 'vision',
              'web_search', 'monitor_check'
            )
          )
    `)

    this.schema.raw(`
      CREATE INDEX usage_records_user_id_created_at_idx
        ON ${this.tableName} (user_id, created_at)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
