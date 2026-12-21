import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K081 / T300 AI-07: add `base_url` and `preset` to `ai_providers` so
 * `google` and `openai_compatible` (Pollinations/OpenCode presets or
 * admin-typed custom HTTPS URLs) live in the same catalog table.
 * Backward compatible: existing openai/anthropic rows keep both null.
 */
export default class extends BaseSchema {
  protected tableName = 'ai_providers'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.text('base_url').nullable()
      table.text('preset').nullable()
    })

    this.schema.raw(`
      ALTER TABLE ai_providers
      ADD CONSTRAINT ai_providers_sdk_provider_check
      CHECK (sdk_provider IN ('openai', 'anthropic', 'google', 'openai_compatible'))
    `)

    this.schema.raw(`
      ALTER TABLE ai_providers
      ADD CONSTRAINT ai_providers_preset_check
      CHECK (
        preset IS NULL
        OR (sdk_provider = 'openai_compatible' AND preset IN ('pollinations', 'opencode'))
      )
    `)

    this.schema.raw(`
      ALTER TABLE ai_providers
      ADD CONSTRAINT ai_providers_custom_base_url_check
      CHECK (
        sdk_provider <> 'openai_compatible'
        OR preset IS NOT NULL
        OR base_url IS NOT NULL
      )
    `)
  }

  async down() {
    this.schema.raw(
      'ALTER TABLE ai_providers DROP CONSTRAINT IF EXISTS ai_providers_custom_base_url_check'
    )
    this.schema.raw('ALTER TABLE ai_providers DROP CONSTRAINT IF EXISTS ai_providers_preset_check')
    this.schema.raw(
      'ALTER TABLE ai_providers DROP CONSTRAINT IF EXISTS ai_providers_sdk_provider_check'
    )
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('base_url')
      table.dropColumn('preset')
    })
  }
}
