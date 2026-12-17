import app from '@adonisjs/core/services/app'
import type { JobDefinition } from '#jobs/define_job'
import { reconcileOutboxJob } from '#jobs/queue/reconcile_outbox'
import { sendEmailJob } from '#jobs/mail/send_email'

/**
 * Registry of the application's background jobs.
 *
 * Job definitions (see `app/jobs/define_job.ts`) are added here as features
 * land, and this preload registers them with the queue integration so they
 * can be enqueued and processed. Registering definitions only stores them:
 * no Redis connection is opened until a job is enqueued or a worker starts,
 * so booting the app (including ace commands such as migrations) never
 * depends on Redis. Tests may register additional test-only definitions on
 * the same singleton via its `register()` method.
 */
export const jobDefinitions: JobDefinition[] = [reconcileOutboxJob, sendEmailJob]

const queue = await app.container.make('queue')
queue.register(...jobDefinitions)
