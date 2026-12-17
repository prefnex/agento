import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'outbox'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.text('job_name').notNullable()
      table.text('queue').notNullable()
      table.jsonb('payload').notNullable()
      table.integer('payload_version').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.uuid('user_id').nullable().references('id').inTable('users').onDelete('CASCADE')
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT outbox_queue_check
          CHECK (queue IN ('interactive', 'outbound', 'scheduled', 'background', 'cpu', 'exec', 'maintenance'))
    `)

    this.schema.raw(`CREATE INDEX outbox_user_id_idx ON ${this.tableName} (user_id)`)
    this.schema.raw(`CREATE INDEX outbox_created_at_idx ON ${this.tableName} (created_at)`)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
