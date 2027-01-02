import { randomUUID } from 'node:crypto'
import type UsageGate from '#contracts/extensions/usage_gate'
import type UsageRecorder from '#contracts/extensions/usage_recorder'
import UsageLifecycle, {
  type UsageAttemptAdmission,
  type UsageAttemptAfterInput,
  type UsageAttemptBeforeInput,
} from '#contracts/extensions/usage_lifecycle'

/**
 * Default `UsageLifecycle` (EXT-15): admission delegates to the stable
 * `UsageGate` (EXT-01) and each successful completion delegates to the
 * stable `UsageRecorder` (EXT-02), so existing extension implementations
 * of those two contracts keep working unchanged (EXT-30) and standalone
 * installs keep appending their ledger rows in the gateway.
 *
 * A failed attempt is not passed to the legacy recorder: it has no
 * measured consumption to record, matching what the recorder saw
 * before this lifecycle existed. Implementations of the lifecycle
 * contract itself still receive every failure completion. Completion
 * is single per attempt identifier, however often `after` is called.
 */
export default class DelegatingUsageLifecycle extends UsageLifecycle {
  private completed = new Set<string>()

  constructor(
    private gate: UsageGate,
    private recorder: UsageRecorder
  ) {
    super()
  }

  async before(input: UsageAttemptBeforeInput): Promise<UsageAttemptAdmission> {
    const attemptId = randomUUID()
    const decision = await this.gate.check({
      actor: input.actor,
      operation: input.operation,
      estimatedUnits: input.estimatedUnits,
    })
    return decision.allowed
      ? { attemptId, allowed: true }
      : { attemptId, allowed: false, reasonCode: decision.reasonCode }
  }

  async after(input: UsageAttemptAfterInput): Promise<void> {
    if (this.completed.has(input.attemptId)) {
      return
    }
    this.completed.add(input.attemptId)
    if (input.outcome !== 'succeeded') {
      return
    }
    const metadata: Record<string, string | number | boolean> = {
      attemptId: input.attemptId,
      source: input.source,
      durationMs: Math.round(input.durationMs),
      cachedTokens: input.cachedTokens,
      viaByok: input.viaByok,
      fallbackUsed: input.fallbackUsed,
    }
    if (input.taskId) {
      metadata.taskId = input.taskId
    }
    if (input.usageRecordId) {
      metadata.usageRecordId = input.usageRecordId
    }
    if (input.ledgerAppendFailed) {
      metadata.ledgerAppendFailed = true
    }
    if (input.audioSeconds !== null && input.audioSeconds !== undefined) {
      metadata.audioSeconds = Math.round(input.audioSeconds * 1000) / 1000
    }
    await this.recorder.record({
      actor: input.actor,
      operation: input.operation,
      provider: input.providerId,
      model: input.modelId,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      costMicros: Math.round(input.providerCostUsd * 1_000_000),
      metadata,
    })
  }
}
