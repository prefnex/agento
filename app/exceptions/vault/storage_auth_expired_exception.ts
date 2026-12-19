import { Exception } from '@adonisjs/core/exceptions'

/**
 * The external location's credentials no longer work (FS-03 auth):
 * the access token was rejected after the single allowed refresh
 * attempt, the refresh secret or the instance OAuth client config
 * is missing, or a secret was refused for its host. Typed so the
 * UI/jobs can tell "reconnect needed" apart from "unreachable".
 */
export default class StorageAuthExpiredException extends Exception {
  static status = 401
  static code = 'STORAGE_AUTH_EXPIRED'

  constructor(message = 'The storage location credentials expired.') {
    super(message, { code: 'STORAGE_AUTH_EXPIRED', status: 401 })
  }
}
