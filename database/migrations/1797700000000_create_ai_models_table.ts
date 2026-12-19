import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'ai_models'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table
        .uuid('provider_id')
        .notNullable()
        .references('id')
        .inTable('ai_providers')
        .onDelete('CASCADE')
      table.text('model_key').notNullable()
      table.specificType('capabilities', 'text[]').notNullable().defaultTo(this.raw("'{chat}'"))
      table.text('price_tier').notNullable().defaultTo('1')
      table.integer('priority').notNullable().defaultTo(0)
      // True provider cost per million tokens (AIM-04). The margin
      // multiplier is Cloud-side only (database.md §8 note) and never
      // stored here. `cost_cache_per_mtok` stays nullable: when unset the
      // gateway prices cached tokens at the input rate.
      table.decimal('cost_input_per_mtok', 20, 6).notNullable().defaultTo(0)
      table.decimal('cost_output_per_mtok', 20, 6).notNullable().defaultTo(0)
      table.decimal('cost_cache_per_mtok', 20, 6).nullable()
      table.decimal('cost_per_minute', 20, 6).nullable()
      table.integer('embedding_dims').notNullable().defaultTo(1024)
      table.boolean('enabled').notNullable().defaultTo(false)
      // Set when the model vanished from the provider's list (AIM-03):
      // never deleted, skipped by resolution, cleared when it reappears.
      table.timestamp('missing_since', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.unique(['provider_id', 'model_key'], 'ai_models_provider_key_unique')
      table.index(['provider_id'], 'ai_models_provider_id_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT ai_models_capabilities_check
          CHECK (
            capabilities <@ ARRAY['chat', 'vision', 'embedding', 'transcribe', 'speech']::text[]
          ),
        ADD CONSTRAINT ai_models_costs_non_negative_check
          CHECK (
            cost_input_per_mtok >= 0
            AND cost_output_per_mtok >= 0
            AND (cost_cache_per_mtok IS NULL OR cost_cache_per_mtok >= 0)
            AND (cost_per_minute IS NULL OR cost_per_minute >= 0)
            AND embedding_dims > 0
          )
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
