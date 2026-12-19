import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'user_keys'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      // Key rotation (ENC-20) creates a new version; old versions stay
      // `retired` so rows encrypted under them (user_secrets) still decrypt.
      table.integer('version').notNullable()
      // The user's key wrapped by the master key (ENC-01, ENC-10): raw
      // XChaCha20-Poly1305 bytes from the K007 KeyProvider, never the key
      // itself. `key_provider` names which provider wrapped it (ENC-04).
      table.binary('wrapped_key').notNullable()
      table.binary('nonce').notNullable()
      table.text('key_provider').notNullable()
      table.text('master_key_ref').nullable()
      table.text('status').notNullable().defaultTo('active')
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.unique(['user_id', 'version'], 'user_keys_user_version_unique')
      table.index(['user_id'], 'user_keys_user_id_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT user_keys_status_check CHECK (status IN ('active', 'retired'))
    `)
    // Exactly one active key per user (database.md §4).
    this.schema.raw(`
      CREATE UNIQUE INDEX user_keys_one_active_idx
        ON ${this.tableName} (user_id) WHERE status = 'active'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
