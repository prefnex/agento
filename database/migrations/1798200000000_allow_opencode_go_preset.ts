import { BaseSchema } from '@adonisjs/lucid/schema'

/** Allows the OpenCode Go subscription as a built-in provider (T300 AI-07). */
export default class extends BaseSchema {
  async up() {
    this.#allow(['pollinations', 'opencode', 'opencode_go'])
  }

  async down() {
    // Its address is already in `base_url`, so the provider stays as a custom one.
    this.schema.raw(`UPDATE ai_providers SET preset = NULL WHERE preset = 'opencode_go'`)
    this.#allow(['pollinations', 'opencode'])
  }

  #allow(presets: string[]) {
    const list = presets.map((preset) => `'${preset}'`).join(', ')
    this.schema.raw('ALTER TABLE ai_providers DROP CONSTRAINT ai_providers_preset_check')
    this.schema.raw(`
      ALTER TABLE ai_providers
      ADD CONSTRAINT ai_providers_preset_check
      CHECK (preset IS NULL OR (sdk_provider = 'openai_compatible' AND preset IN (${list})))
    `)
  }
}
