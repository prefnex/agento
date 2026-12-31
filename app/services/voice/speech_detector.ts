import { PCM_BYTES_PER_SECOND } from '#services/voice/pcm'

const FRAME_MS = 20
const FRAME_BYTES = (PCM_BYTES_PER_SECOND * FRAME_MS) / 1000
/** This much loud sound is speech, and not a click. */
const START_FRAMES = 120 / FRAME_MS
/** This much quiet means the user is done. */
const END_FRAMES = 700 / FRAME_MS
const MIN_LEVEL = 350
const MAX_NOISE = 1500

/**
 * Notices when the user starts and stops speaking, by loudness against the
 * noise of the room. Only for the way without a realtime model, whose
 * provider does this itself (T308 LVC-05, LVC-13).
 */
export default class SpeechDetector {
  private rest: Buffer = Buffer.alloc(0)
  private noise = 100
  private loud = 0
  private quiet = 0
  private speaking = false

  hear(audio: Buffer): Array<'start' | 'stop'> {
    const changes: Array<'start' | 'stop'> = []
    const sound = this.rest.length > 0 ? Buffer.concat([this.rest, audio]) : audio
    let at = 0
    for (; at + FRAME_BYTES <= sound.length; at += FRAME_BYTES) {
      const level = this.level(sound, at)
      // Ends lower than it starts, so a soft last word is not cut.
      const limit = Math.max(MIN_LEVEL, this.noise * 3) * (this.speaking ? 0.6 : 1)
      if (level > limit) {
        this.loud += 1
        this.quiet = 0
      } else {
        this.quiet += 1
        this.loud = 0
      }
      // Follows a noise that stays, quickly down and slowly up.
      const speed = level < this.noise ? 0.2 : this.speaking ? 0.001 : 0.02
      this.noise = Math.min(MAX_NOISE, this.noise + (level - this.noise) * speed)

      if (!this.speaking && this.loud >= START_FRAMES) {
        this.speaking = true
        changes.push('start')
      } else if (this.speaking && this.quiet >= END_FRAMES) {
        this.speaking = false
        changes.push('stop')
      }
    }
    this.rest = sound.subarray(at)
    return changes
  }

  private level(sound: Buffer, from: number): number {
    let sum = 0
    for (let at = from; at < from + FRAME_BYTES; at += 2) {
      sum += sound.readInt16LE(at) ** 2
    }
    return Math.sqrt(sum / (FRAME_BYTES / 2))
  }
}
