import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AiGateway, {
  aiProviderServes,
  type RealtimeVoiceInput,
  type RealtimeVoiceSession,
} from '#contracts/ai_gateway'
import AiRouting from '#contracts/ai_routing'
import UsageGate from '#contracts/extensions/usage_gate'
import UsageRecorder from '#contracts/extensions/usage_recorder'
import VoiceRefusedException from '#exceptions/voice/voice_refused_exception'
import type { Actor } from '#services/actor'

/** How often an open conversation asks whether it may go on. */
export const VOICE_GATE_INTERVAL_MS = 15_000

export interface OpenVoiceInput extends Omit<RealtimeVoiceInput, 'userId'> {
  /** The allowance ended during the conversation, which is being closed. */
  onRefused: (reasonCode: string) => void
}

/** Live voice sessions, inside what the user is allowed (T308 LVC-01, LVC-08). */
@inject()
export default class RealtimeVoiceService {
  constructor(
    private gateway: AiGateway,
    private routing: AiRouting,
    private gate: UsageGate,
    private recorder: UsageRecorder
  ) {}

  /** Whether a model can hold a voice conversation, so the button can be offered. */
  async isAvailable(): Promise<boolean> {
    const { chosen, automatic } = await this.routing.candidates('realtime')
    return [...chosen, ...automatic].some(
      ({ provider }) => provider.apiKeyEncrypted !== null && aiProviderServes('realtime', provider)
    )
  }

  async open(
    actor: Actor,
    input: OpenVoiceInput,
    gateIntervalMs = VOICE_GATE_INTERVAL_MS
  ): Promise<RealtimeVoiceSession> {
    const { onRefused, ...request } = input
    const first = await this.gate.check({ actor, operation: 'voice' })
    if (!first.allowed) {
      throw new VoiceRefusedException(first.reasonCode)
    }

    const session = await this.gateway.openRealtimeVoice({ ...request, userId: actor.userId })
    const timer = setInterval(async () => {
      try {
        const decision = await this.gate.check({ actor, operation: 'voice' })
        if (!decision.allowed) {
          clearInterval(timer)
          onRefused(decision.reasonCode)
          await session.close()
        }
      } catch (error) {
        logger.use('app').warn({ err: error, userId: actor.userId }, 'Voice allowance check failed')
      }
    }, gateIntervalMs)

    const outcome = session.outcome.then(async (result) => {
      clearInterval(timer)
      try {
        await this.recorder.record({
          actor,
          operation: 'voice',
          provider: result.providerId,
          model: result.modelId,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          units: Math.ceil(result.seconds),
          costMicros: Math.round(result.providerCostUsd * 1_000_000),
          metadata: { dropped: result.dropped, viaByok: result.viaByok },
        })
      } catch (error) {
        logger.use('app').warn({ err: error, userId: actor.userId }, 'Voice usage record failed')
      }
      return result
    })
    return { ...session, outcome }
  }
}
