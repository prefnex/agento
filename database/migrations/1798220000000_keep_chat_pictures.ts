import { BaseSchema } from '@adonisjs/lucid/schema'

/** Keeps the pictures of a chat as long as their messages (P005 ACC-33, T304 FIL-23). */
export default class extends BaseSchema {
  async up() {
    this.#allow(['user', 'generated', 'draft', 'chat'])
    this.schema.raw(`
      ALTER TABLE vault_files
        ADD COLUMN message_id uuid NULL,
        ADD CONSTRAINT vault_files_message_check CHECK ((origin = 'chat') = (message_id IS NOT NULL))
    `)
    // No foreign key: the primary key of the partition-ready messages is composite (DAT-23).
    this.schema.raw(`
      CREATE UNIQUE INDEX vault_files_message_unique
        ON vault_files (message_id) WHERE message_id IS NOT NULL
    `)
  }

  async down() {
    // Without their rows the daily reconciler deletes the bytes (FS-14).
    this.schema.raw(`DELETE FROM vault_files WHERE origin = 'chat'`)
    this.schema.raw('ALTER TABLE vault_files DROP COLUMN message_id')
    this.#allow(['user', 'generated', 'draft'])
  }

  #allow(origins: string[]) {
    const list = origins.map((origin) => `'${origin}'`).join(', ')
    this.schema.raw('ALTER TABLE vault_files DROP CONSTRAINT vault_files_origin_check')
    this.schema.raw(
      `ALTER TABLE vault_files ADD CONSTRAINT vault_files_origin_check CHECK (origin IN (${list}))`
    )
  }
}
