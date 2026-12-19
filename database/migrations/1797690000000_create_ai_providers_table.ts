import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'ai_providers'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.text('name').notNullable()
      // AI SDK provider id (`openai`, `anthropic`, ...). Adding a provider
      // later is a new catalog row plus an SDK package (AI-06); the core
      // negotiation stays unchanged.
      table.text('sdk_provider').notNullable()
      // Provider API key encrypted with APP_KEY at rest (EML-10 mail-secret
      // precedent), write-only: never returned by any transformer (AIM-01).
      table.binary('api_key_encrypted').nullable()
      table.boolean('enabled').notNullable().defaultTo(true)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
