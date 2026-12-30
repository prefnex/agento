import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * One row per screen control session (P026, T306 DC-10, DC-13): its state
 * survives a worker restart. What is seen or typed is never stored here.
 */
export default class extends BaseSchema {
  protected tableName = 'screen_control_sessions'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.uuid('task_id').notNullable().references('id').inTable('tasks').onDelete('CASCADE')
      table
        .uuid('device_id')
        .notNullable()
        .references('id')
        .inTable('user_devices')
        .onDelete('CASCADE')
      table
        .enum('status', ['running', 'paused', 'waiting_approval', 'ended'])
        .notNullable()
        .defaultTo('running')
      table.text('end_reason').nullable()
      table.integer('steps_count').notNullable().defaultTo(0)
      table.timestamp('started_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.timestamp('ended_at', { useTz: true }).nullable()

      table.index(['user_id', 'started_at'], 'screen_control_sessions_user_started_idx')
      table.index(['task_id'], 'screen_control_sessions_task_idx')
    })
    // DC-13: one session per device at a time.
    this.schema.raw(`
      CREATE UNIQUE INDEX screen_control_sessions_one_active_idx
        ON ${this.tableName} (device_id) WHERE status <> 'ended'
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
