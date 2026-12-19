import vine from '@vinejs/vine'
import { defineJob, PermanentJobError } from '#jobs/define_job'

/**
 * The wire definition of one isolated-exec request on the `exec`
 * queue (T401 QL-01, EX-12): the payload the dispatcher enqueues on
 * the dedicated exec Redis and the standalone executor service
 * consumes. The job data is stamped `{ v, data }` by the queue
 * integration (QL-24) on both sides.
 *
 * The core worker never handles this job: exec jobs exist only on the
 * dedicated exec Redis, which core workers do not serve. The handler
 * is a fail-closed guard — if a core worker ever picks one up (e.g. a
 * misconfigured shared Redis), it dead-letters permanently instead of
 * running another queue's work. No secret values ever ride in this
 * payload (EX-18): `credentialRef` is an id, and `args` are the
 * already-validated tool arguments the worker prepared.
 */
export const execRequestJob = defineJob({
  name: 'exec.request',
  queue: 'exec',
  version: 1,
  payload: vine.create({
    requestId: vine.string(),
    toolName: vine.string(),
    args: vine.record(vine.any()),
    deadlineMs: vine.number().withoutDecimals().min(1),
    networkAllowlist: vine.array(vine.string()),
    credentialRef: vine.string().optional(),
  }),
  async handle() {
    throw new PermanentJobError(
      'exec.request is consumed by the executor service, not the core worker'
    )
  },
})
