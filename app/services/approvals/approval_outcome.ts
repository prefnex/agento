import type { TaskStepStatus } from '#services/conversations/conversation_service'

/** What came of an action after its approval. */
export type ApprovalOutcome = 'working' | 'done' | 'failed' | 'unknown' | 'not_done'

const OUTCOMES: Record<TaskStepStatus, ApprovalOutcome> = {
  pending: 'working',
  executing: 'working',
  succeeded: 'done',
  failed: 'failed',
  unknown: 'unknown',
  skipped: 'not_done',
}

/**
 * Read from the step, never from the decision: approved is not done. A
 * withdrawal that came after the action started did not stop it (APR-19),
 * so its step still counts. Null when there is no step to follow, as for a
 * message scheduled for later.
 */
export function approvalOutcome(
  approvalStatus: string,
  stepStatus: string | null
): ApprovalOutcome | null {
  const outcome = stepStatus ? (OUTCOMES[stepStatus as TaskStepStatus] ?? null) : null
  if (approvalStatus === 'approved') {
    return outcome
  }
  const wasTooLate = stepStatus !== 'pending' && outcome !== 'not_done'
  return approvalStatus === 'withdrawn' && wasTooLate ? outcome : null
}
