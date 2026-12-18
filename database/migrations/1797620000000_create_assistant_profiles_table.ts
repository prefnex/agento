import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'assistant_profiles'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('user_id').primary().references('id').inTable('users').onDelete('CASCADE')
      table.text('assistant_name').notNullable()
      table
        .uuid('personality_preset_id')
        .nullable()
        .references('id')
        .inTable('assistant_presets')
        .onDelete('SET NULL')
      table
        .uuid('style_preset_id')
        .nullable()
        .references('id')
        .inTable('assistant_presets')
        .onDelete('SET NULL')
      table.text('custom_description').notNullable().defaultTo('')
      table.text('avatar_preset').notNullable().defaultTo('')
      // Reserved for the R32 `vault_files` FK (ON DELETE SET NULL); no FK yet.
      table.uuid('avatar_file_id').nullable()
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
