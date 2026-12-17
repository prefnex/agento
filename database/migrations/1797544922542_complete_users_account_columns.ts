import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'users'

  async up() {
    this.schema.raw('CREATE EXTENSION IF NOT EXISTS citext')

    this.schema.raw(
      `ALTER TABLE ${this.tableName} ALTER COLUMN email TYPE citext USING email::citext`
    )

    this.schema.alterTable(this.tableName, (table) => {
      table.text('role').notNullable().defaultTo('user')
      table.text('status').notNullable().defaultTo('active')
      table.text('locale').notNullable().defaultTo('en')
      table.text('timezone').notNullable().defaultTo('UTC')
      table.timestamp('email_verified_at', { useTz: true }).nullable()
      table.timestamp('paused_until', { useTz: true }).nullable()
      table.timestamp('closed_at', { useTz: true }).nullable()
      table.timestamp('purge_after', { useTz: true }).nullable()
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT users_role_check
          CHECK (role IN ('user', 'instance_admin')),
        ADD CONSTRAINT users_status_check
          CHECK (status IN ('active', 'paused', 'closed', 'suspended')),
        ADD CONSTRAINT users_locale_check
          CHECK (locale IN ('ar', 'en'))
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        DROP CONSTRAINT IF EXISTS users_role_check,
        DROP CONSTRAINT IF EXISTS users_status_check,
        DROP CONSTRAINT IF EXISTS users_locale_check
    `)

    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('role')
      table.dropColumn('status')
      table.dropColumn('locale')
      table.dropColumn('timezone')
      table.dropColumn('email_verified_at')
      table.dropColumn('paused_until')
      table.dropColumn('closed_at')
      table.dropColumn('purge_after')
    })

    this.schema.raw(
      `ALTER TABLE ${this.tableName} ALTER COLUMN email TYPE varchar(254) USING email::varchar(254)`
    )
  }
}
