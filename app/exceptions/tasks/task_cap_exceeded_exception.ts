import { Exception } from '@adonisjs/core/exceptions'

/**
 * An over-cap plan refused at creation (K052, TSK-15 creation half):
 * `reason` is `max_steps` or `max_seconds`; nothing is persisted.
 */
export default class TaskCapExceededException extends Exception {
  static status = 422
  static code = 'TASK_CAP_EXCEEDED'

  constructor(
    public reason: 'max_steps' | 'max_seconds',
    public limit: number,
    public actual: number
  ) {
    super('The task plan exceeds the instance cap.', { code: 'TASK_CAP_EXCEEDED', status: 422 })
  }
}
