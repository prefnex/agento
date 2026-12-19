import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import TaskRunnerService from '#services/tasks/task_runner_service'

/**
 * K053 background dispatch: one idempotent wake-up per task state
 * change (Q-01..03). The payload carries the task id only; all
 * state lives in Postgres, so a redelivery or a Redis wipe simply
 * re-runs the same pass. Lands on the `background` queue (T401).
 */
export const taskDispatchJob = defineJob({
  name: 'task.dispatch',
  queue: 'background',
  version: 1,
  payload: vine.create({
    taskId: vine.string().uuid(),
  }),
  async handle(data) {
    const runner = await app.container.make(TaskRunnerService)
    await runner.dispatchTask(data.taskId)
  },
})
