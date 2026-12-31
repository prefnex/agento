import logger from '@adonisjs/core/services/logger'
import type AiGateway from '#contracts/ai_gateway'
import type { RealtimeVoiceEvent, RealtimeVoiceSession } from '#contracts/ai_gateway'
import { pcmSeconds, pcmToWav, SpeechBuffer } from '#services/voice/pcm'
import VoiceUsage from '#services/voice/voice_usage'

/** The provider says that the user speaks a little after they started. */
const BEFORE_SPEECH_SECONDS = 1

/**
 * Writes what the user said beside a realtime session whose provider does
 * not return it (T308 LVC-11). The reply never waits for it.
 */
export default class WrittenSpeech {
  private speech = new SpeechBuffer(BEFORE_SPEECH_SECONDS)
  private usage = new VoiceUsage()
  private running = new Set<Promise<void>>()
  private sentences = 0

  constructor(
    private gateway: AiGateway,
    private owner: { userId: string; language?: string },
    private onEvent: (event: RealtimeVoiceEvent) => void
  ) {}

  notice(event: RealtimeVoiceEvent): void {
    if (event.type === 'user-speaking') {
      this.speech.start()
    } else if (event.type === 'user-silent') {
      const work = this.write(this.speech.take()).finally(() => this.running.delete(work))
      this.running.add(work)
    }
  }

  wrap(session: RealtimeVoiceSession): RealtimeVoiceSession {
    return {
      ...session,
      writesUserText: true,
      sendAudio: (audio) => {
        this.speech.add(audio)
        session.sendAudio(audio)
      },
      outcome: session.outcome.then(async (outcome) => {
        await Promise.allSettled([...this.running])
        const { providerCostUsd } = this.usage.sum()
        return { ...outcome, providerCostUsd: outcome.providerCostUsd + providerCostUsd }
      }),
    }
  }

  private async write(audio: Buffer): Promise<void> {
    const id = `sentence-${++this.sentences}`
    let text = ''
    try {
      const result = await this.gateway.transcribe({
        ...this.owner,
        audio: pcmToWav(audio),
        seconds: pcmSeconds(audio),
      })
      this.usage.add(result)
      text = result.text
    } catch (error) {
      logger
        .use('app')
        .warn({ err: error, userId: this.owner.userId }, 'A spoken sentence could not be written')
    }
    this.onEvent({ type: 'user-text', id, text })
  }
}
