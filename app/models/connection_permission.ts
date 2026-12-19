import { scope } from '@adonisjs/lucid/orm'
import { ConnectionPermissionSchema } from '#database/schema'

/**
 * One fine-grained grant on a connection (INT-14): a permission name
 * (`read`, `draft`, `send`, `delete`, ...) optionally scoped to one
 * resource (a calendar, a folder). A null resource means the whole
 * connection. Rows are granted/revoked exactly — the tool gate
 * (CN-04) reads them at execution time.
 */
export default class ConnectionPermission extends ConnectionPermissionSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
