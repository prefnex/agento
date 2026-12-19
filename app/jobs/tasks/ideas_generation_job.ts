import { createHash } from 'node:crypto'
import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'
import AssistantIdeasService, {
  GENERATE_IDEAS_JOB_NAME,
} from '#services/tasks/assistant_ideas_service'
import UserRecipientService from '#services/account/user_recipient_service'

/** Bounded BullMQ retries for one generation run (K054). */
export const IDEAS_GENERATION_ATTEMPTS = 2

/**
 * One user's daily/manual ideas generation run (K054, TSK-13):
 * resolves the service and delegates. Gateway failures rethrow for
 * the bounded retries configured at enqueue; a user deleted between
 * enqueue and run simply generates nothing (the bundle reads come
 * back empty and the model is told to say nothing).
 */
export const generateIdeasForUserJob = defineJob({
  name: GENERATE_IDEAS_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
  }),
  async handle(data) {
    const ideas = await app.container.make(AssistantIdeasService)
    await ideas.generateForUser(data.userId)
  },
})

/**
 * Deterministic per-user stagger (K054): a delay inside the first
 * hour derived from the user id, so the daily wave never hits the
 * gateway with every user at once and a re-run of the same day's
 * sweep lands on the same slot.
 */
export function ideasStaggerDelayMs(userId: string): number {
  const digest = createHash('sha256').update(userId).digest()
  return (digest.readUInt16BE(0) % 3600) * 1000
}

/** BullMQ jobId for one user's slot in one day's sweep (K054 dedupe). */
export function ideasDailyJobId(userId: string, day: Date): string {
  const stamp = day.toISOString().slice(0, 10)
  return `ideas-daily-${userId}-${stamp}`
}

/**
 * Daily ideas sweep (K054): expires/unsnoozes globally, then
 * enqueues one staggered generation job per account. Scheduled
 * daily from `start/queue.ts`; one user's enqueue failure never
 * aborts the sweep (the drift-sweep posture, K061).
 */
export const dailyIdeasSweepJob = defineJob({
  name: 'ideas.daily_sweep',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const ideas = await app.container.make(AssistantIdeasService)
    await ideas.sweepAll()

    const recipients = await app.container.make(UserRecipientService)
    const userIds = await recipients.listAllUserIds()
    if (userIds.length === 0) {
      return
    }

    const queue = await app.container.make('queue')
    const today = new Date()
    for (const userId of userIds) {
      try {
        await queue.enqueue(
          generateIdeasForUserJob.name,
          { userId },
          {
            jobId: ideasDailyJobId(userId, today),
            attempts: IDEAS_GENERATION_ATTEMPTS,
            backoff: { type: 'exponential', delay: 1000 },
            delay: ideasStaggerDelayMs(userId),
            removeOnComplete: true,
          }
        )
      } catch (error) {
        logger
          .use('app')
          .warn(
            { userId, reason: 'ideas_enqueue_failed', err: error },
            'Ideas sweep could not enqueue one user; continuing with the rest'
          )
      }
    }
  },
})
