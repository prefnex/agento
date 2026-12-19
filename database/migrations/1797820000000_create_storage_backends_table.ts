import { BaseSchema } from '@adonisjs/lucid/schema'
import encryption from '@adonisjs/core/services/encryption'

/**
 * The `storage_backends` registry (K049, T202 FS-08/FS-12 — design
 * recorded in the K049 task's Database changes): every physical
 * managed-storage location is one row. Connection secrets live in
 * `config_encrypted`, encrypted with the instance APP_KEY path used
 * by mail settings (K011), and never leave the server (FS-12).
 * Seeded with the one managed-local backend every install starts
 * with; its config is `{}` — the local arm resolves the default
 * vault directory (`VAULT_STORAGE_DIR` or `storage/vault`).
 */
const CONFIG_PURPOSE = 'storage_backends.config'

export const SEEDED_LOCAL_BACKEND_ID = '11111111-1111-7111-8111-111111111149'

export default class extends BaseSchema {
  protected tableName = 'storage_backends'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.text('name').notNullable()
      table.text('kind').notNullable().checkIn(['local', 's3'])
      table.binary('config_encrypted').notNullable()
      table.text('status').notNullable().defaultTo('active')
      table.integer('weight').notNullable().defaultTo(1)
      table.bigInteger('capacity_bytes').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['status'], 'storage_backends_status_idx')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT storage_backends_status_check
          CHECK (status IN ('active', 'read_only', 'draining'))
        , ADD CONSTRAINT storage_backends_weight_check CHECK (weight >= 1)
    `)

    const configEncrypted = Buffer.from(
      encryption.encrypt(JSON.stringify({}), undefined, CONFIG_PURPOSE),
      'utf8'
    )
    this.schema.raw(
      `INSERT INTO ${this.tableName}
         (id, name, kind, config_encrypted, status, weight, capacity_bytes)
       VALUES (
         '${SEEDED_LOCAL_BACKEND_ID}', 'Local disk', 'local',
         '\\x${configEncrypted.toString('hex')}'::bytea,
         'active', 1, NULL
       )`
    )
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
