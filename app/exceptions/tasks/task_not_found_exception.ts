import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for planned tasks (K052, IAM-12). */
export default class TaskNotFoundException extends Exception {
  static status = 404
  static code = 'TASK_NOT_FOUND'

  constructor() {
    super('Task not found.', { code: 'TASK_NOT_FOUND', status: 404 })
  }
}
