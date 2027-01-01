import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AiGateway, {
  aiProviderServes,
  knownVoices,
  realtimeWritesUserText,
  type RealtimeVoiceInput,
  type RealtimeVoiceSession,
} from '#contracts/ai_gateway'
import AiRouting from '#contracts/ai_routing'
import UsageGate from '#contracts/extensions/usage_gate'
import UsageRecorder from '#contracts/extensions/usage_recorder'
import AiUnavailableException from '#exceptions/ai/ai_unavailable_exception'
import VoiceRefusedException from '#exceptions/voice/voice_refused_exception'
import type { Actor } from '#services/actor'
import { listenAndSpeak } from '#services/voice/listen_and_speak'
import WrittenSpeech from '#services/voice/written_speech'

/** How often an open conversation asks whether it may go on. */
export const VOICE_GATE_INTERVAL_MS = 15_000

export interface OpenVoiceInput extends Omit<RealtimeVoiceInput, 'userId'> {
  /** The user's language, for the model that writes what they say. */
  language?: string
  /** How a model that only reads should say it (LVC-16). */
  directions?: string
  /** The tool that gets every sentence when there is no realtime model (LVC-13). */
  assistantTool: string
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

  /** Whether a voice conversation can be held, so the button can be offered (ACC-42). */
  async isAvailable(): Promise<boolean> {
    const ways = await this.ways()
    return ways.realtime || ways.listenAndSpeak
  }

  /** The voices a user can choose from: those of the model they will hear (LVC-12). */
  async voices(): Promise<string[]> {
    const ways = await this.ways()
    const speaker = ways.realtime ? 'realtime' : ways.listenAndSpeak ? 'speech' : null
    const [model] = speaker ? await this.usable(speaker) : []
    return model ? [...knownVoices(model.model)] : []
  }

  /** Refuses when the user may not hold a voice conversation now (LVC-08). */
  async assertAllowed(actor: Actor): Promise<void> {
    const decision = await this.gate.check({ actor, operation: 'voice' })
    if (!decision.allowed) {
      throw new VoiceRefusedException(decision.reasonCode)
    }
  }

  async open(
    actor: Actor,
    input: OpenVoiceInput,
    gateIntervalMs = VOICE_GATE_INTERVAL_MS
  ): Promise<RealtimeVoiceSession> {
    const { onRefused } = input
    await this.assertAllowed(actor)
    const session = await this.start(actor, input)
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

  /** The realtime model, or hearing and speaking with a model each when there is none. */
  private async start(actor: Actor, input: OpenVoiceInput): Promise<RealtimeVoiceSession> {
    const { userId } = actor
    const { instructions, tools, language, voice, directions, assistantTool, onEvent } = input
    const ways = await this.ways()
    if (ways.realtime) {
      const written = new WrittenSpeech(this.gateway, { userId, language }, onEvent)
      let writes = false
      try {
        const session = await this.gateway.openRealtimeVoice({
          userId,
          voice,
          instructions,
          tools,
          onEvent: (event) => {
            onEvent(event)
            if (writes) written.notice(event)
          },
        })
        writes = !session.writesUserText
        return writes ? written.wrap(session) : session
      } catch (error) {
        if (!(error instanceof AiUnavailableException) || !ways.listenAndSpeak) {
          throw error
        }
      }
    }
    if (!ways.listenAndSpeak) {
      throw new AiUnavailableException()
    }
    return listenAndSpeak(this.gateway, {
      userId,
      language,
      voice,
      directions,
      tool: assistantTool,
      onEvent,
    })
  }

  private async ways(): Promise<{ realtime: boolean; listenAndSpeak: boolean }> {
    const [realtime, transcribe, speech] = await Promise.all(
      (['realtime', 'transcribe', 'speech'] as const).map((capability) => this.usable(capability))
    )
    return {
      // Both sides are kept as text (ACC-40), so someone must write the user's.
      realtime: realtime.some(
        ({ provider }) => transcribe.length > 0 || realtimeWritesUserText(provider)
      ),
      listenAndSpeak: transcribe.length > 0 && speech.length > 0,
    }
  }

  /** The models that can serve, in the order they are tried. */
  private async usable(capability: 'realtime' | 'transcribe' | 'speech') {
    const { chosen, automatic } = await this.routing.candidates(capability)
    return [...chosen, ...automatic].filter(
      ({ provider }) => provider.apiKeyEncrypted !== null && aiProviderServes(capability, provider)
    )
  }
}
