import type { Actor } from '#services/actor'
import type { UsageOperation } from '#contracts/extensions/usage_gate'

/**
 * Stable extension-point contract (EXT-02, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 */
export interface UsageRecordInput {
  actor: Actor
  operation: UsageOperation
  provider: string
  model: string
  inputTokens?: number
  outputTokens?: number
  units?: number
  costMicros?: number
  metadata?: Record<string, string | number | boolean>
}

export default abstract class UsageRecorder {
  abstract record(input: UsageRecordInput): Promise<void>
}
