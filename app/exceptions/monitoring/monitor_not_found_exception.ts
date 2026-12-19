import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for monitors (K057, IAM-12): foreign ids read as missing. */
export default class MonitorNotFoundException extends Exception {
  static status = 404
  static code = 'MONITOR_NOT_FOUND'

  constructor() {
    super('Monitor not found.', { code: 'MONITOR_NOT_FOUND', status: 404 })
  }
}
