import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-01, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * Caller rule (EXT-11): approval and rejection decisions must never call
 * `UsageGate`.
 */
export type UsageOperation = 'ai' | 'voice' | 'monitor'

export interface UsageGateInput {
  actor: Actor
  operation: UsageOperation
  estimatedUnits?: number
}

export type UsageGateDecision = { allowed: true } | { allowed: false; reasonCode: string }

export default abstract class UsageGate {
  abstract check(input: UsageGateInput): Promise<UsageGateDecision>
}
