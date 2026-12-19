import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'user_secrets'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // The user key version that encrypted this row (ENC-30, SCR-01).
      // Kept per-row so a retired key version still decrypts its secrets
      // until they are rotated onto the active version.
      table.uuid('user_key_id').notNullable().references('id').inTable('user_keys')
      // API keys and official-link tokens only (SEC-05): there is
      // deliberately no `password` kind in this version.
      table.text('kind').notNullable()
      table.text('label').notNullable()
      // The single service host this secret may be sent to (SCR-04).
      table.text('allowed_host').notNullable()
      // XChaCha20-Poly1305 ciphertext + nonce of the value under the
      // user key (ENC-12/13/30). The plaintext never touches the DB.
      table.binary('ciphertext').notNullable()
      table.binary('nonce').notNullable()
      table.timestamp('expires_at', { useTz: true }).nullable()
      table.timestamp('rotated_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      // The connections table lands with R38; until then `connection_id`
      // is a plain nullable uuid with no FK (mirrors the K037 task_id
      // sequencing). R38's migration adds the FK.
      table.uuid('connection_id').nullable()
      // BYOK binding (AI-05): the catalog provider this key may serve.
      table
        .uuid('ai_provider_id')
        .nullable()
        .references('id')
        .inTable('ai_providers')
        .onDelete('SET NULL')

      table.index(['user_id'], 'user_secrets_user_id_idx')
      table.index(['user_id', 'kind'], 'user_secrets_user_kind_idx')
      table.index(['user_id', 'ai_provider_id'], 'user_secrets_user_provider_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT user_secrets_kind_check
          CHECK (kind IN ('oauth_access', 'oauth_refresh', 'api_key', 'byok'))
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
