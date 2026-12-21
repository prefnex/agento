import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Extend `ai_models.capabilities` CHECK constraint with `tools`,
 * `reasoning`, and `image` so the admin catalog accurately tags
 * tool-calling, reasoning, and image-generation models (instead of
 * mislabeling image models like FLUX as `chat`).
 */
export default class extends BaseSchema {
  protected tableName = 'ai_models'

  async up() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT IF EXISTS ai_models_capabilities_check,
        ADD CONSTRAINT ai_models_capabilities_check
          CHECK (
            capabilities <@ ARRAY[
              'chat',
              'vision',
              'embedding',
              'transcribe',
              'speech',
              'tools',
              'reasoning',
              'image'
            ]::text[]
          )
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT IF EXISTS ai_models_capabilities_check,
        ADD CONSTRAINT ai_models_capabilities_check
          CHECK (
            capabilities <@ ARRAY['chat', 'vision', 'embedding', 'transcribe', 'speech']::text[]
          )
    `)
  }
}
