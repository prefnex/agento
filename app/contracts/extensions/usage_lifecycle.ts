import type { Actor } from '#services/actor'
import type { UsageOperation } from '#contracts/extensions/usage_gate'

/**
 * Stable extension-point contract (EXT-15, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * One attempt is one real dispatch to an upstream provider (or one
 * non-model check): `before` runs before the dispatch and admits or
 * refuses it under the attempt's own identifier, and exactly one
 * `after` reports how that attempt ended — success or failure — with
 * the ledger row it appended (when the append worked), the measured
 * tokens, cost and duration, and the provider, model, key source,
 * fallback and task correlation. Retries and fallbacks are distinct
 * attempts with distinct identifiers; a refused admission has a
 * `before` and no dispatch, so it never earns an `after`.
 *
 * Metadata here is codes and measurements only: never prompts, key
 * material, error bodies or other protected payloads (P009, T600).
 *
 * Caller rule (EXT-11): approval and rejection decisions, and executing
 * the exact action an approval granted, never call this lifecycle.
 * Subsequent model work is admitted normally.
 */
export type UsageAttemptOutcome = 'succeeded' | 'failed'

export interface UsageAttemptBeforeInput {
  actor: Actor
  operation: UsageOperation
  /** What is being admitted: a capability or check kind, e.g. `chat`. */
  source: string
  taskId?: string | null
  providerId?: string
  modelId?: string
  estimatedUnits?: number
}

export type UsageAttemptAdmission =
  { attemptId: string; allowed: true } | { attemptId: string; allowed: false; reasonCode: string }

export interface UsageAttemptAfterInput {
  attemptId: string
  actor: Actor
  operation: UsageOperation
  source: string
  taskId?: string | null
  outcome: UsageAttemptOutcome
  providerId: string
  modelId: string
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  /** True provider cost in USD, as appended to the ledger. */
  providerCostUsd: number
  /** How long the attempt took, from dispatch to its end. */
  durationMs: number
  /** Audio seconds for voice attempts; null otherwise. */
  audioSeconds?: number | null
  viaByok: boolean
  fallbackUsed: boolean
  /** Ledger row this attempt appended, when the append succeeded. */
  usageRecordId?: string
  /** True when appending the ledger row failed (the attempt still ran). */
  ledgerAppendFailed?: boolean
  /** Provider error code/name for a failed attempt; never a message. */
  errorCode?: string
  errorName?: string
}

export default abstract class UsageLifecycle {
  /** Admits one attempt before dispatch; refusal means zero upstream calls. */
  abstract before(input: UsageAttemptBeforeInput): Promise<UsageAttemptAdmission>
  /** Reports the single end of an admitted attempt. */
  abstract after(input: UsageAttemptAfterInput): Promise<void>
}
