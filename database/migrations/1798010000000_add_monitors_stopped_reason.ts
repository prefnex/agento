import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Monitor stop provenance (K062-R8): `stopped_reason` records WHY a
 * monitor stopped — `user` (the owner stopped it), `connection`
 * (the INT-21/23 cascade stopped it when its connection went away),
 * or `expired` (MON-03 end reached). Reconnect resume reactivates
 * ONLY `connection`-stopped monitors, so a monitor the user stopped
 * by hand is never resurrected by reconnecting an account (INT-23).
 */
export default class extends BaseSchema {
  protected tableName = 'monitors'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.text('stopped_reason').nullable().defaultTo(null)
    })
    this.schema.raw(`
      ALTER TABLE monitors
        ADD CONSTRAINT monitors_stopped_reason_check
          CHECK (
            stopped_reason IS NULL
            OR stopped_reason IN ('user', 'connection', 'expired')
          )
    `)
  }

  async down() {
    this.schema.raw(`ALTER TABLE monitors DROP CONSTRAINT monitors_stopped_reason_check`)
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('stopped_reason')
    })
  }
}
