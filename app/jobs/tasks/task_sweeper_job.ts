import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import TaskRunnerService from '#services/tasks/task_runner_service'

/**
 * K053 per-minute promotion sweeper (BG-04/Q-06): promotes queued
 * tasks into free concurrency slots, resumes resource-paused
 * tasks, re-dispatches running/decided-approval tasks, and
 * generates due goal reports. Scheduled every minute on the
 * maintenance queue from `start/queue.ts` (K006 pattern).
 */
export const taskSweeperJob = defineJob({
  name: 'task.sweep',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const runner = await app.container.make(TaskRunnerService)
    await runner.runSweep()
  },
})
