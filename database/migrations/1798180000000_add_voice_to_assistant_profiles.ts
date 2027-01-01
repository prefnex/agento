import { BaseSchema } from '@adonisjs/lucid/schema'

/** The voice the user chose for the assistant (P005 ACC-49). Null: the default one. */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('assistant_profiles', (table) => {
      table.text('voice').nullable()
    })
  }

  async down() {
    this.schema.alterTable('assistant_profiles', (table) => {
      table.dropColumn('voice')
    })
  }
}
