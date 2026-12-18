import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'auth_tokens'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('purpose').notNullable()
      table.binary('token_hash').notNullable().unique()
      table.specificType('new_email', 'citext').nullable()
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.timestamp('used_at', { useTz: true }).nullable()

      table.index(['user_id', 'purpose'], 'auth_tokens_user_id_purpose_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT auth_tokens_purpose_check
          CHECK (purpose IN ('verify_email', 'reset_password', 'change_email', 'reauth'))
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
