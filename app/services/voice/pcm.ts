import { REALTIME_VOICE_SAMPLE_RATE } from '#contracts/ai_gateway'

const BYTES_PER_SAMPLE = 2
export const PCM_BYTES_PER_SECOND = REALTIME_VOICE_SAMPLE_RATE * BYTES_PER_SAMPLE

export function pcmSeconds(audio: Buffer): number {
  return audio.length / PCM_BYTES_PER_SECOND
}

/** The same sound as a WAV file, which is what speech to text models read. */
export function pcmToWav(audio: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + audio.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(REALTIME_VOICE_SAMPLE_RATE, 24)
  header.writeUInt32LE(PCM_BYTES_PER_SECOND, 28)
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(audio.length, 40)
  return Buffer.concat([header, audio])
}

/**
 * Keeps the last moments of the sound, and all of it while the user speaks:
 * speech is noticed a little after it starts. In memory only (LVC-07).
 */
export class SpeechBuffer {
  private chunks: Buffer[] = []
  private bytes = 0
  private capturing = false

  constructor(
    private beforeSeconds: number,
    private maxSeconds = 120
  ) {}

  add(audio: Buffer): void {
    this.chunks.push(audio)
    this.bytes += audio.length
    const limit = (this.capturing ? this.maxSeconds : this.beforeSeconds) * PCM_BYTES_PER_SECOND
    while (this.chunks.length > 1 && this.bytes - this.chunks[0].length >= limit) {
      this.bytes -= this.chunks.shift()!.length
    }
  }

  start(): void {
    this.capturing = true
  }

  take(): Buffer {
    const speech = Buffer.concat(this.chunks)
    this.capturing = false
    this.chunks = []
    this.bytes = 0
    return speech
  }
}
