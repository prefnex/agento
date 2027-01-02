import { BaseSchema } from '@adonisjs/lucid/schema'

/** The thinking level of each chat, and the steps kept with a reply (P005 ACC-52..54). */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE conversations
        ADD COLUMN thinking_level text NOT NULL DEFAULT 'medium',
        ADD CONSTRAINT conversations_thinking_level_check
          CHECK (thinking_level IN ('low', 'medium', 'high', 'max'))
    `)
    this.schema.raw('ALTER TABLE messages ADD COLUMN work text NULL')
  }

  async down() {
    this.schema.raw('ALTER TABLE messages DROP COLUMN work')
    this.schema.raw('ALTER TABLE conversations DROP COLUMN thinking_level')
  }
}
