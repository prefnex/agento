import { Exception } from '@adonisjs/core/exceptions'

/**
 * A status write the task's current state forbids (K052, TSK-08):
 * pausing a finished task, resuming a `waiting_input` plan without
 * confirming it, editing a running plan. `reason` is a stable enum.
 */
export default class InvalidTaskTransitionException extends Exception {
  static status = 422
  static code = 'INVALID_TASK_TRANSITION'

  constructor(public reason: string) {
    super('The task transition is not allowed.', { code: 'INVALID_TASK_TRANSITION', status: 422 })
  }
}
