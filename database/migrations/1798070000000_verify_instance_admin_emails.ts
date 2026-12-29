import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * K104 (ACC-14): the admin's email is verified without a link. New admins
 * are created verified; this covers the ones who signed up before.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      UPDATE users
        SET email_verified_at = now(), updated_at = now()
        WHERE role = 'instance_admin' AND email_verified_at IS NULL
    `)
  }

  /** Not reversible: which admins were unverified is not recorded. */
  async down() {}
}
