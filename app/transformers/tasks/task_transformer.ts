import { BaseTransformer } from '@adonisjs/core/transformers'

export interface TaskStepData {
  id: string
  seq: number
  kind: string
  title: string
  toolName: string | null
  sensitive: boolean
  status: string
  dependsOnIndexes: number[]
  createdAt: string | null
}

/** Plain task row produced by the tasks read side (K052). */
export interface TaskResource {
  id: string
  title: string | null
  status: string
  pausedReason: string | null
  goalId: string | null
  conversationId: string
  createdAt: string | null
  startedAt: string | null
  finishedAt: string | null
  currentStepTitle: string | null
  tools: string[]
  steps: TaskStepData[]
  resultSummary: string | null
  /** Dashboard tab group: running | waiting | done (screens §3.6). */
  group: 'running' | 'waiting' | 'done'
  approvalsCount: number
}

export type TaskData = TaskResource

/** Status → tab group (screens §3.6): queued/running run; waiting_input, waiting_approval and paused wait; the rest are done. */
export function taskGroup(status: string): TaskResource['group'] {
  if (status === 'queued' || status === 'running') {
    return 'running'
  }
  if (status === 'waiting_input' || status === 'waiting_approval' || status === 'paused') {
    return 'waiting'
  }
  return 'done'
}

/** One task row + inspector payload of the `/tasks` page. */
export default class TaskTransformer extends BaseTransformer<TaskResource> {
  toObject(): TaskData {
    return { ...this.resource }
  }
}
