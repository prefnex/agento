import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'passkeys'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.binary('credential_id').notNullable().unique()
      table.binary('public_key').notNullable()
      table.bigInteger('sign_count').notNullable().defaultTo(0)
      table.specificType('transports', 'text[]').notNullable().defaultTo(this.raw(`'{}'::text[]`))
      table.text('name').notNullable()
      table.timestamp('last_used_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('NOW()'))

      this.schema.raw(
        `CREATE INDEX passkeys_user_id_created_at_idx ON ${this.tableName} (user_id, created_at DESC)`
      )
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
