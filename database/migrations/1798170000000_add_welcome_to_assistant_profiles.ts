import { BaseSchema } from '@adonisjs/lucid/schema'

/** The welcome of the first conversation (P004 ACC-47). */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('assistant_profiles', (table) => {
      // When the user chose how to begin. Null: the welcome still waits.
      table.timestamp('welcomed_at', { useTz: true }).nullable()
      // The conversation it runs in, and the draft that waits for a yes.
      table.jsonb('welcome').nullable()
    })
    // Whoever is here already knows the assistant.
    this.defer(async (db) => {
      await db.from('assistant_profiles').update({ welcomed_at: new Date() })
    })
  }

  async down() {
    this.schema.alterTable('assistant_profiles', (table) => {
      table.dropColumns('welcomed_at', 'welcome')
    })
  }
}
