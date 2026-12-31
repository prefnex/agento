import type { AiCallOutcome } from '#contracts/ai_gateway'

/** What several calls of one conversation used together. */
export default class VoiceUsage {
  private total: AiCallOutcome = {
    // A conversation in which nothing was said used no model.
    modelId: 'none',
    providerId: 'none',
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    providerCostUsd: 0,
    viaByok: false,
    fallbackUsed: false,
  }

  add(call: AiCallOutcome): void {
    const { total } = this
    this.total = {
      modelId: total.modelId === 'none' ? call.modelId : total.modelId,
      providerId: total.providerId === 'none' ? call.providerId : total.providerId,
      inputTokens: total.inputTokens + call.inputTokens,
      outputTokens: total.outputTokens + call.outputTokens,
      cachedTokens: total.cachedTokens + call.cachedTokens,
      providerCostUsd: total.providerCostUsd + call.providerCostUsd,
      viaByok: total.viaByok || call.viaByok,
      fallbackUsed: total.fallbackUsed || call.fallbackUsed,
    }
  }

  sum(): AiCallOutcome {
    return this.total
  }
}
