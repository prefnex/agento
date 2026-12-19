import { scope } from '@adonisjs/lucid/orm'
import { TaskStepSchema } from '#database/schema'

export const TASK_STEP_KINDS = ['model', 'tool', 'input', 'approval'] as const
export type TaskStepKind = (typeof TASK_STEP_KINDS)[number]

export const TASK_STEP_STATUSES = [
  'pending',
  'executing',
  'succeeded',
  'failed',
  'unknown',
  'skipped',
] as const
export type TaskStepStatus = (typeof TASK_STEP_STATUSES)[number]

export default class TaskStep extends TaskStepSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
