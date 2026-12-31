import { experimental_connectRealtime, type Experimental_RealtimeModel } from 'ai'
import { WebSocket } from 'ws'
import {
  REALTIME_VOICE_SAMPLE_RATE,
  type AiTokenUsage,
  type AiToolDefinition,
  type RealtimeVoiceEvent,
} from '#contracts/ai_gateway'

/** Opening waits this long, then the next model is tried. */
export const REALTIME_OPEN_TIMEOUT_MS = 10_000
const REALTIME_CLOSE_TIMEOUT_MS = 3_000

export interface RealtimeCallerRequest {
  model: Experimental_RealtimeModel
  instructions: string
  voice?: string
  tools?: readonly AiToolDefinition[]
  writesUserText: boolean
  onEvent: (event: RealtimeVoiceEvent) => void
}

export interface RealtimeCallerSession {
  readonly writesUserText: boolean
  sendAudio(audio: Buffer): void
  answerTool(callId: string, name: string, output: unknown): void
  stopAnswer(): void
  close(): Promise<void>
  /** Settles when the connection is over. Never rejects. */
  readonly ended: Promise<{ usage: AiTokenUsage; dropped: boolean }>
}

function toArgs(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { value }
  } catch {
    return {}
  }
}

/**
 * One realtime connection of the AI SDK, as the events our contract knows.
 * The SDK marks this part experimental, so only this file touches it (T308).
 */
export async function openRealtimeSession(
  request: RealtimeCallerRequest
): Promise<RealtimeCallerSession> {
  const { onEvent } = request
  const format = { type: 'audio/pcm', rate: REALTIME_VOICE_SAMPLE_RATE }
  const opening = new AbortController()
  const timer = setTimeout(() => opening.abort(), REALTIME_OPEN_TIMEOUT_MS)
  const connection = await experimental_connectRealtime({
    model: request.model,
    webSocket: WebSocket,
    abortSignal: opening.signal,
    sessionConfig: {
      instructions: request.instructions,
      outputModalities: ['audio'],
      inputAudioFormat: format,
      outputAudioFormat: format,
      outputAudioTranscription: {},
      turnDetection: { type: 'server-vad' },
      ...(request.voice ? { voice: request.voice } : {}),
      ...(request.writesUserText ? { inputAudioTranscription: {} } : {}),
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function' as const,
              name: tool.name,
              description: tool.description,
              parameters: tool.parametersSchema,
            })),
          }
        : {}),
    },
  }).finally(() => clearTimeout(timer))

  const usage: AiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
  let closing = false
  let answering = false
  let owesAnswer = false
  const waiting = new Set<string>()
  let said = ''

  type ClientEvent = Parameters<typeof connection.send>[0]
  const send = (event: ClientEvent) => {
    // A failed send means the connection is going away, and `ended` says so.
    connection.send(event).catch(() => {})
  }
  // The model speaks about the results once it has all of them, and never
  // while it is still speaking: the provider refuses a second answer then.
  const askForAnswer = () => {
    if (owesAnswer && !answering && waiting.size === 0) {
      owesAnswer = false
      send({ type: 'response-create' })
    }
  }

  const listen = async () => {
    for await (const event of connection.events) {
      if ('usage' in event && event.usage && 'inputTokens' in event.usage) {
        usage.inputTokens += event.usage.inputTokens ?? 0
        usage.outputTokens += event.usage.outputTokens ?? 0
        usage.cachedTokens += event.usage.cachedInputTokens ?? 0
      }
      switch (event.type) {
        case 'audio-delta':
          onEvent({ type: 'audio', audio: Buffer.from(event.delta, 'base64') })
          break
        case 'speech-started':
          onEvent({ type: 'user-speaking' })
          break
        case 'speech-stopped':
          onEvent({ type: 'user-silent' })
          break
        case 'input-transcription-completed':
          onEvent({ type: 'user-text', id: event.itemId, text: event.transcript })
          break
        case 'audio-transcript-delta':
          said += event.delta
          break
        case 'audio-transcript-done': {
          const text = (event.transcript ?? said).trim()
          said = ''
          if (text) onEvent({ type: 'assistant-text', text })
          break
        }
        case 'function-call-arguments-done':
          waiting.add(event.callId)
          onEvent({
            type: 'tool-call',
            call: { id: event.callId, name: event.name, args: toArgs(event.arguments) },
          })
          break
        case 'response-created':
          answering = true
          // This answer already sees the results that were sent before it.
          owesAnswer = false
          break
        case 'response-done':
          answering = false
          onEvent({ type: 'answer-done' })
          askForAnswer()
          break
      }
    }
  }

  return {
    writesUserText: request.writesUserText,
    sendAudio: (audio) => send({ type: 'input-audio-append', audio: audio.toString('base64') }),
    answerTool: (callId, name, output) => {
      waiting.delete(callId)
      owesAnswer = true
      send({
        type: 'conversation-item-create',
        item: { type: 'function-call-output', callId, name, output: JSON.stringify(output) },
      })
      askForAnswer()
    },
    stopAnswer: () => {
      if (answering) send({ type: 'response-cancel' })
    },
    close: async () => {
      closing = true
      await connection.close({ timeoutMs: REALTIME_CLOSE_TIMEOUT_MS }).catch(() => {})
    },
    ended: listen().then(
      () => ({ usage, dropped: !closing }),
      () => ({ usage, dropped: !closing })
    ),
  }
}
