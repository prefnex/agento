import { scope } from '@adonisjs/lucid/orm'
import { TaskSchema } from '#database/schema'

/** The 8 task states (TSK-07), mirrored by the migration CHECK. */
export const TASK_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'paused',
  'completed',
  'failed',
  'cancelled',
] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const PAUSED_REASONS = ['user', 'budget', 'connection', 'file'] as const
export type PausedReason = (typeof PAUSED_REASONS)[number]

export default class Task extends TaskSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
