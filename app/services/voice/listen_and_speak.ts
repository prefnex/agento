import logger from '@adonisjs/core/services/logger'
import type AiGateway from '#contracts/ai_gateway'
import type { AiSpeakResult, RealtimeVoiceEvent, RealtimeVoiceSession } from '#contracts/ai_gateway'
import { pcmSeconds, pcmToWav, SpeechBuffer } from '#services/voice/pcm'
import SpeechDetector from '#services/voice/speech_detector'
import { spokenPieces } from '#services/voice/spoken_text'
import VoiceUsage from '#services/voice/voice_usage'

const BEFORE_SPEECH_SECONDS = 0.4

export interface ListenAndSpeakInput {
  userId: string
  language?: string
  voice?: string | null
  /** How the reply should be said (LVC-16). */
  directions?: string
  /** The tool that every sentence of the user is handed to. */
  tool: string
  onEvent: (event: RealtimeVoiceEvent) => void
}

/**
 * A voice conversation without a realtime model (T308 LVC-13): one model
 * writes what the user said, whoever answers the tool call replies, and
 * another model reads the reply. It looks like a realtime session from the
 * outside, so the conversation around it is the same.
 */
export function listenAndSpeak(
  gateway: AiGateway,
  { userId, language, voice, directions, tool, onEvent }: ListenAndSpeakInput
): RealtimeVoiceSession {
  const openedAt = performance.now()
  const detector = new SpeechDetector()
  const speech = new SpeechBuffer(BEFORE_SPEECH_SECONDS)
  const usage = new VoiceUsage()
  const running = new Set<Promise<void>>()
  let sentences = 0
  let userSpeaking = false
  let closed = false
  // Goes up when what is being said must stop.
  let round = 0

  const run = (work: Promise<void>) => {
    const tracked = work.finally(() => running.delete(tracked))
    running.add(tracked)
  }

  const write = async (audio: Buffer) => {
    const id = `sentence-${++sentences}`
    let text = ''
    try {
      const result = await gateway.transcribe({
        userId,
        audio: pcmToWav(audio),
        seconds: pcmSeconds(audio),
        language,
      })
      usage.add(result)
      text = result.text
    } catch (error) {
      logger.use('app').warn({ err: error, userId }, 'A spoken sentence could not be written')
    }
    onEvent({ type: 'user-text', id, text })
    if (text && !closed) {
      onEvent({ type: 'tool-call', call: { id, name: tool, args: { request: text } } })
    } else {
      // A noise, or a failure: nothing will be answered.
      onEvent({ type: 'answer-done' })
    }
  }

  const say = async (text: string) => {
    const mine = ++round
    const pieces = spokenPieces(text)
    const prepare = (piece: string | undefined): Promise<AiSpeakResult | null> | null =>
      piece === undefined
        ? null
        : gateway.speak({ userId, text: piece, voice, directions }).then(
            (result) => {
              usage.add(result)
              return result
            },
            (error: unknown) => {
              logger.use('app').warn({ err: error, userId }, 'A reply could not be read aloud')
              return null
            }
          )
    let next = userSpeaking ? null : prepare(pieces.shift())
    while (next) {
      const [clip, after] = [await next, mine === round ? prepare(pieces.shift()) : null]
      if (mine !== round || closed) {
        await after
        return
      }
      if (clip) onEvent({ type: 'clip', audio: clip.audio, mimeType: clip.mimeType })
      next = after
    }
    onEvent({ type: 'answer-done' })
  }

  let finish: () => void
  const ended = new Promise<void>((resolve) => {
    finish = resolve
  })

  return {
    writesUserText: true,
    sendAudio: (audio) => {
      if (closed) return
      speech.add(audio)
      for (const change of detector.hear(audio)) {
        if (change === 'start') {
          userSpeaking = true
          round += 1
          speech.start()
          onEvent({ type: 'user-speaking' })
        } else {
          userSpeaking = false
          onEvent({ type: 'user-silent' })
          run(write(speech.take()))
        }
      }
    },
    answerTool: (_callId, _name, output) => {
      const { reply } = output as { reply?: unknown }
      if (typeof reply === 'string' && !closed) run(say(reply))
    },
    stopAnswer: () => {
      round += 1
    },
    close: async () => {
      if (closed) return
      closed = true
      round += 1
      // What is being written is still stored and counted.
      await Promise.allSettled([...running])
      finish()
    },
    outcome: ended.then(() => ({
      ...usage.sum(),
      seconds: (performance.now() - openedAt) / 1000,
      dropped: false,
    })),
  }
}
