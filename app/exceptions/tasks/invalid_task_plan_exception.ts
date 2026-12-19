import { Exception } from '@adonisjs/core/exceptions'

/**
 * A planner output that cannot be persisted (K052): bad kind, unknown
 * tool, broken dependency indexes. `reason` is a stable enum the
 * tools surface to the model; `toolName` carries the offending tool
 * when the reason is `unknown_tool`.
 */
export default class InvalidTaskPlanException extends Exception {
  static status = 422
  static code = 'INVALID_TASK_PLAN'

  constructor(
    public reason: string,
    public toolName?: string
  ) {
    super('The task plan is invalid.', { code: 'INVALID_TASK_PLAN', status: 422 })
  }
}
