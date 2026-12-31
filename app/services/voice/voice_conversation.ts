import logger from '@adonisjs/core/services/logger'
import {
  REALTIME_VOICE_SAMPLE_RATE,
  type AiToolCall,
  type RealtimeVoiceEvent,
  type RealtimeVoiceSession,
} from '#contracts/ai_gateway'
import type {
  VoiceEndReason,
  VoiceLink,
  VoiceLinkEvent,
  VoiceLinkHandler,
} from '#contracts/voice_link'
import { pcmSeconds } from '#services/voice/pcm'

/** A provider may still change the text of a sentence for this long. */
const TEXT_SETTLES_MS = 1500
const TEXT_TIMEOUT_MS = 10_000
/** About how fast a voice speaks, for a clip whose length is unknown. */
const CLIP_BYTES_PER_SECOND = 8_000

export interface VoiceConversationWork {
  /** Keeps what was said in the chat, and returns the message's id. */
  store(role: 'user' | 'assistant', text: string): Promise<string>
  /** The assistant's answer to a stored message, or a sentence that says it is late. */
  ask(messageId: string, signal: AbortSignal): Promise<string>
}

/** One thing the user said, on its way to becoming text. */
class Sentence {
  id: string | null = null
  messageId: string | null = null
  private text = ''
  private done = false
  private timer: NodeJS.Timeout
  private resolve!: (text: string) => void
  readonly written = new Promise<string>((resolve) => {
    this.resolve = resolve
  })

  constructor() {
    this.timer = setTimeout(() => this.finish(), TEXT_TIMEOUT_MS)
  }

  write(id: string, text: string): void {
    this.id = id
    this.text = text.trim()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.finish(), this.text ? TEXT_SETTLES_MS : 0)
  }

  settle(): void {
    if (this.text) this.finish()
  }

  private finish(): void {
    if (this.done) return
    this.done = true
    clearTimeout(this.timer)
    this.resolve(this.text)
  }
}

/**
 * One open voice conversation: sound both ways, what both sides said in the
 * chat as text, and the assistant's own turn behind the tool (T308 LVC-06).
 * What is said is stored one after the other, and waits while the assistant
 * works, so the chat reads in the order it happened.
 */
export default class VoiceConversation implements VoiceLinkHandler {
  private session: RealtimeVoiceSession | null = null
  private chain: Promise<void> = Promise.resolve()
  private stopped = new AbortController()
  private sentences: Sentence[] = []
  private timer: NodeJS.Timeout
  private finished: Promise<void> | null = null

  private quietSince = Date.now()
  private userSpeaking = false
  private asking = 0

  private answering = false
  private said: string[] = []
  private calledTool = false
  /** The voice is repeating the assistant's answer, which is already in the chat. */
  private repeats = false
  private repeatsNext = false

  constructor(
    private owner: { userId: string; conversationId: string },
    private link: VoiceLink,
    private work: VoiceConversationWork,
    idleMs: number,
    private onEnd: () => void
  ) {
    this.timer = setInterval(
      () => {
        const busy = this.userSpeaking || this.asking > 0
        if (!busy && Date.now() - this.quietSince >= idleMs) this.end('idle')
      },
      Math.min(1000, idleMs)
    )
  }

  /** The model is connected: the user may speak. */
  begin(session: RealtimeVoiceSession): void {
    this.session = session
    void session.outcome.then(({ dropped }) => {
      if (dropped) this.end('failed')
    })
    if (this.finished) {
      void session.close()
      return
    }
    this.quietSince = Date.now()
    this.link.sendEvent({ type: 'ready', sampleRate: REALTIME_VOICE_SAMPLE_RATE })
  }

  hear(audio: Buffer): void {
    if (!this.finished) this.session?.sendAudio(audio)
  }

  end(reason: VoiceEndReason): void {
    if (this.finished) return
    this.finished = this.finish(reason)
    this.onEnd()
  }

  /** Resolves when everything that was said is stored. */
  async whenFinished(): Promise<void> {
    await this.finished
  }

  private async finish(reason: VoiceEndReason): Promise<void> {
    clearInterval(this.timer)
    this.link.end(reason)
    // The turn itself goes on, and its answer comes in the chat.
    this.stopped.abort()
    await this.session?.close()
    await this.session?.outcome
    this.keepAnswer()
    await this.chain
  }

  receive(event: RealtimeVoiceEvent): void {
    switch (event.type) {
      case 'audio':
        this.speaks(pcmSeconds(event.audio))
        if (!this.finished) this.link.sendAudio(event.audio)
        break
      case 'clip':
        this.speaks(event.audio.length / CLIP_BYTES_PER_SECOND)
        if (!this.finished) {
          this.link.sendEvent({ type: 'clip', mimeType: event.mimeType })
          this.link.sendAudio(event.audio)
        }
        break
      case 'user-speaking':
        this.userSpeaking = true
        this.quietSince = Date.now()
        this.shows({ type: 'user-speaking' })
        break
      case 'user-silent':
        this.userSpeaking = false
        this.quietSince = Date.now()
        this.hears()
        this.shows({ type: 'user-silent' })
        break
      case 'user-text':
        this.sentenceFor(event.id).write(event.id, event.text)
        break
      case 'assistant-text':
        this.settle()
        this.answering = true
        this.said.push(event.text)
        break
      case 'tool-call':
        this.settle()
        this.answering = true
        this.calledTool = true
        this.askAssistant(event.call)
        break
      case 'answer-done':
        this.settle()
        this.keepAnswer()
        this.answering = false
        this.repeats = this.repeatsNext
        this.repeatsNext = false
        this.shows({ type: 'answer-done' })
        break
    }
  }

  private shows(event: VoiceLinkEvent): void {
    if (!this.finished) this.link.sendEvent(event)
  }

  /** Sound arrives faster than it is played, so the quiet starts after it. */
  private speaks(seconds: number): void {
    this.settle()
    this.answering = true
    this.quietSince = Math.max(this.quietSince, Date.now()) + seconds * 1000
  }

  private hears(): Sentence {
    const sentence = new Sentence()
    this.sentences.push(sentence)
    this.next(async () => {
      const text = await sentence.written
      if (text) sentence.messageId = await this.work.store('user', text)
    })
    return sentence
  }

  private sentenceFor(id: string): Sentence {
    return (
      this.sentences.find((sentence) => sentence.id === id) ??
      this.sentences.find((sentence) => sentence.id === null) ??
      this.hears()
    )
  }

  private settle(): void {
    for (const sentence of this.sentences.slice(-3)) sentence.settle()
  }

  /** Keeps what the voice said, unless it is the assistant's answer or "one moment". */
  private keepAnswer(): void {
    const text = this.said.join('\n').trim()
    const keeps = text !== '' && !this.repeats && !this.calledTool
    this.said = []
    this.calledTool = false
    if (keeps) {
      this.next(async () => {
        await this.work.store('assistant', text)
      })
    }
  }

  private askAssistant(call: AiToolCall): void {
    const sentence = this.sentences.at(-1)
    this.asking += 1
    if (this.asking === 1) this.shows({ type: 'working', on: true })
    this.next(async () => {
      try {
        // The user's own words when there are any, and not the model's version.
        const request = typeof call.args.request === 'string' ? call.args.request.trim() : ''
        let messageId = sentence?.messageId ?? null
        if (messageId === null && request) {
          messageId = await this.work.store('user', request)
          if (sentence) sentence.messageId = messageId
        }
        if (messageId === null) return
        const reply = await this.work.ask(messageId, this.stopped.signal)
        if (this.finished) return
        if (this.answering) this.repeatsNext = true
        else this.repeats = true
        this.session?.answerTool(call.id, call.name, { reply })
      } finally {
        this.asking -= 1
        if (this.asking === 0) this.shows({ type: 'working', on: false })
        this.quietSince = Date.now()
      }
    })
  }

  private next(work: () => Promise<void>): void {
    this.chain = this.chain.then(work).catch((error: unknown) => {
      logger
        .use('app')
        .error({ err: error, ...this.owner }, 'A step of a voice conversation failed')
      this.end('failed')
    })
  }
}
