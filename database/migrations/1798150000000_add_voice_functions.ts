import { BaseSchema } from '@adonisjs/lucid/schema'

const CAPABILITIES = [
  'chat',
  'vision',
  'embedding',
  'transcribe',
  'speech',
  'tools',
  'reasoning',
  'image',
]
const KINDS = ['chat', 'embedding', 'transcribe', 'speech', 'vision', 'web_search', 'monitor_check']

const listOf = (values: string[]) => values.map((value) => `'${value}'`).join(', ')

/**
 * The voice functions (P020 AIM-11): a model that hears and speaks by itself
 * (`realtime`), the voices a model offers, and the voice the admin chose.
 */
export default class extends BaseSchema {
  async up() {
    this.#constrain([...CAPABILITIES, 'realtime'], [...KINDS, 'realtime'])
    this.schema.alterTable('ai_models', (table) => {
      table.specificType('voices', 'text[]').notNullable().defaultTo('{}')
    })
    this.schema.alterTable('ai_function_models', (table) => {
      table.text('voice').nullable()
    })

    // Pollinations' voice models were stored as chat models, which they can't
    // be, and a sync never takes a capability away from an enabled model.
    this.defer(async (db) => {
      const pollinations = `provider_id IN (SELECT id FROM ai_providers WHERE preset = 'pollinations')`
      await db.rawQuery(
        `UPDATE ai_models
         SET capabilities = array_remove(array_remove(array_remove(array_remove(capabilities, 'chat'), 'vision'), 'transcribe'), 'speech')
           || CASE WHEN model_key ~* :writesOnly THEN '{}'::text[] ELSE ARRAY['realtime'] END
         WHERE ${pollinations} AND model_key ~* :live`,
        { live: '[-_](realtime|live)([-_.:]|$)', writesOnly: 'transcribe|scribe' }
      )
      await db.rawQuery(
        `UPDATE ai_models
         SET capabilities = array_remove(array_remove(capabilities, 'chat'), 'vision')
         WHERE ${pollinations} AND 'speech' = ANY (capabilities)`
      )
    })
  }

  async down() {
    this.defer(async (db) => {
      await db.rawQuery(
        `UPDATE ai_models SET capabilities = array_remove(capabilities, 'realtime')`
      )
      await db.rawQuery(`UPDATE usage_records SET kind = 'speech' WHERE kind = 'realtime'`)
    })
    this.schema.alterTable('ai_function_models', (table) => {
      table.dropColumn('voice')
    })
    this.schema.alterTable('ai_models', (table) => {
      table.dropColumn('voices')
    })
    this.#constrain(CAPABILITIES, KINDS)
  }

  #constrain(capabilities: string[], kinds: string[]) {
    this.schema.raw(`
      ALTER TABLE ai_models
        DROP CONSTRAINT IF EXISTS ai_models_capabilities_check,
        ADD CONSTRAINT ai_models_capabilities_check
          CHECK (capabilities <@ ARRAY[${listOf(capabilities)}]::text[])
    `)
    this.schema.raw(`
      ALTER TABLE usage_records
        DROP CONSTRAINT IF EXISTS usage_records_kind_check,
        ADD CONSTRAINT usage_records_kind_check CHECK (kind IN (${listOf(kinds)}))
    `)
  }
}
