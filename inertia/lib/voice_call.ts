import { PostJsonError } from '~/lib/post_json'
import { VoiceMicrophone, VoicePlayer } from '~/lib/voice_sound'
import { openVoiceTicket } from '~/lib/voice_ticket'

/** Mirrors `VoiceEndReason` in `app/contracts/voice_link.ts`. */
type ServerEndReason =
  'user' | 'idle' | 'allowance' | 'failed' | 'restart' | 'signed_out' | 'refused'

export type VoiceEndReason =
  | ServerEndReason
  | 'mic_blocked'
  | 'mic_missing'
  /** The browser gives the microphone to HTTPS and localhost only. */
  | 'insecure'
  /** The connection was lost, or never opened. */
  | 'lost'

/** Mirrors `VoiceLinkEvent` in `app/contracts/voice_link.ts`, and its end. */
type ServerEvent =
  | { type: 'ready'; sampleRate: number }
  | { type: 'user-speaking' }
  | { type: 'user-silent' }
  | { type: 'answer-done' }
  | { type: 'working'; on: boolean }
  | { type: 'clip'; mimeType: string }
  | { type: 'ended'; reason: ServerEndReason }

export type VoicePhase = 'connecting' | 'listening' | 'thinking' | 'speaking'

export interface VoiceEnding {
  reason: VoiceEndReason
  /** What the server says to the user, when it refused. */
  message: string | null
}

/** Nothing answers a noise: the screen goes back to listening. */
const NO_ANSWER_MS = 15_000
/** The network is behind: sound this old is no use. */
const MAX_WAITING_BYTES = 512 * 1024

/**
 * One voice conversation from the browser's side (T308 LVC-04, LVC-05): the
 * microphone to the server, and the assistant's voice from it. The server
 * notices when the user speaks. The microphone closes however it ends.
 */
export class VoiceCall {
  private microphone: VoiceMicrophone | null = null
  private player: VoicePlayer | null = null
  private socket: WebSocket | null = null
  private hasEnded = false
  private isMuted = false
  private nextIsFile = false

  private isReady = false
  private isAnswering = false
  private isWorking = false
  private awaitsAnswer = false
  private answerTimer: number | undefined
  private shown: VoicePhase = 'connecting'

  constructor(
    private conversationId: string,
    private onPhase: (phase: VoicePhase) => void,
    private onEnd: (ending: VoiceEnding) => void
  ) {}

  async start(): Promise<void> {
    // Browsers hide it on an address that is not secure.
    if (!('mediaDevices' in navigator)) {
      this.finish('insecure')
      return
    }
    window.addEventListener('pagehide', this.end)
    try {
      const microphone = await VoiceMicrophone.open(() => this.finish('mic_missing'))
      if (this.hasEnded) {
        microphone.close()
        return
      }
      this.microphone = microphone
      microphone.muted = this.isMuted
    } catch (error) {
      const isBlocked = error instanceof DOMException && error.name === 'NotAllowedError'
      this.finish(isBlocked ? 'mic_blocked' : 'mic_missing')
      return
    }
    try {
      const { ticket, address } = await openVoiceTicket(this.conversationId)
      if (!this.hasEnded) this.connect(ticket, address)
    } catch (error) {
      const message = error instanceof PostJsonError ? error.userMessage : null
      this.finish(message ? 'refused' : 'lost', message)
    }
  }

  end = (): void => this.finish('user')

  mute(isMuted: boolean): void {
    this.isMuted = isMuted
    if (this.microphone) this.microphone.muted = isMuted
  }

  /** Who is heard now: the user, or the assistant while he speaks. */
  meter() {
    return (this.shown === 'speaking' ? this.player : this.microphone)?.meter ?? null
  }

  private connect(ticket: string, address: string): void {
    const socket = new WebSocket(address)
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.onopen = () => socket.send(JSON.stringify({ type: 'start', ticket }))
    socket.onclose = () => this.finish('lost')
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (this.hasEnded) return
      if (typeof data === 'string') {
        this.receive(JSON.parse(data) as ServerEvent)
      } else {
        this.isAnswering = true
        this.expectAnswer(false)
        this.player?.add(data, this.nextIsFile ? 'file' : 'pcm')
        this.nextIsFile = false
      }
    }
  }

  private receive(event: ServerEvent): void {
    switch (event.type) {
      case 'ready':
        void this.begin(event.sampleRate)
        break
      case 'user-speaking':
        this.isAnswering = false
        this.expectAnswer(false)
        this.player?.drop()
        break
      case 'user-silent':
        this.expectAnswer(true)
        break
      case 'answer-done':
        this.isAnswering = false
        this.expectAnswer(false)
        break
      case 'working':
        this.isWorking = event.on
        this.expectAnswer(!event.on)
        break
      case 'clip':
        this.nextIsFile = true
        break
      case 'ended':
        this.finish(event.reason)
        return
    }
    this.show()
  }

  private async begin(rate: number): Promise<void> {
    try {
      this.player = new VoicePlayer(rate, () => this.show())
      await this.microphone?.listen(rate, (pcm) => {
        const { socket } = this
        if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_WAITING_BYTES) {
          socket.send(pcm)
        }
      })
      this.isReady = true
      this.show()
    } catch {
      this.finish('mic_missing')
    }
  }

  private expectAnswer(expects: boolean): void {
    window.clearTimeout(this.answerTimer)
    this.awaitsAnswer = expects
    if (expects) {
      this.answerTimer = window.setTimeout(() => {
        this.awaitsAnswer = false
        this.show()
      }, NO_ANSWER_MS)
    }
  }

  private show(): void {
    if (this.hasEnded || !this.isReady) return
    const phase =
      this.isAnswering || this.player?.isPlaying
        ? 'speaking'
        : this.isWorking || this.awaitsAnswer
          ? 'thinking'
          : 'listening'
    if (phase !== this.shown) {
      this.shown = phase
      this.onPhase(phase)
    }
  }

  private finish(reason: VoiceEndReason, message: string | null = null): void {
    if (this.hasEnded) return
    this.hasEnded = true
    window.removeEventListener('pagehide', this.end)
    window.clearTimeout(this.answerTimer)
    this.microphone?.close()
    this.player?.close()
    this.socket?.close()
    this.onEnd({ reason, message })
  }
}
