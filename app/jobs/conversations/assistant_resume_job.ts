import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { DeferredJobError, defineJob } from '#jobs/define_job'
import AssistantRunService from '#services/conversations/assistant_run_service'

/** How soon a lock-busy resume retries its pickup (attempt-free). */
const LOCK_BUSY_RETRY_MS = 1000

/**
 * K040 resume: an approval decision (approve/reject/withdraw/expire)
 * enqueues this job through the outbox in the decision transaction;
 * the run service resumes the parked task — executing the approved
 * step (hash re-verified, exactly once) and continuing the model
 * loop, or landing the honest failed-step outcome. A lock-busy
 * pickup defers attempt-free, like the turn job.
 */
export const assistantResumeJob = defineJob({
  name: 'assistant.turn.resume',
  queue: 'interactive',
  version: 1,
  payload: vine.create({
    taskId: vine.string().uuid(),
    approvalId: vine.string().uuid(),
  }),
  async handle(data) {
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.resumeParkedTurn({
      taskId: data.taskId,
      approvalId: data.approvalId,
    })
    if (outcome === 'lock_busy') {
      throw new DeferredJobError(Date.now() + LOCK_BUSY_RETRY_MS)
    }
  },
})
