import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ApprovalService from '#services/approvals/approval_service'

/**
 * Approval expiry sweep (K040, TSK-18): flips overdue pending
 * approvals to `expired` and resumes their parked tasks as
 * failed-step outcomes. Scheduled every 5 minutes on the
 * maintenance queue from `start/queue.ts`, like the other sweeps.
 */
export const expireApprovalsJob = defineJob({
  name: 'approval.expire_pending',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const approvals = await app.container.make(ApprovalService)
    await approvals.expirePending()
  },
})
