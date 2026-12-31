import { test } from '@japa/runner'
import { PCM_BYTES_PER_SECOND } from '#services/voice/pcm'
import SpeechDetector from '#services/voice/speech_detector'
import { spokenPieces, toSpokenText } from '#services/voice/spoken_text'

function sound(seconds: number, loudness: number): Buffer {
  const pcm = Buffer.alloc(Math.round((seconds * PCM_BYTES_PER_SECOND) / 2) * 2)
  for (let at = 0; at < pcm.length; at += 2) {
    pcm.writeInt16LE(Math.round(Math.sin(at / 20) * loudness), at)
  }
  return pcm
}

test.group('Hearing and reading aloud (K126)', () => {
  test('speech is noticed over the noise of the room, and a click is not', ({ assert }) => {
    const detector = new SpeechDetector()
    // In the uneven pieces a network brings.
    const hear = (pcm: Buffer) => {
      const changes = []
      for (let at = 0; at < pcm.length; at += 1501) {
        changes.push(...detector.hear(pcm.subarray(at, at + 1501)))
      }
      return changes
    }
    assert.deepEqual(hear(sound(2, 250)), [])
    assert.deepEqual(hear(sound(0.05, 9000)), [])
    assert.deepEqual(hear(sound(0.5, 250)), [])
    assert.deepEqual(hear(sound(1, 6000)), ['start'])
    // A pause between two words is not the end.
    assert.deepEqual(hear(sound(0.4, 250)), [])
    assert.deepEqual(hear(sound(0.5, 6000)), [])
    assert.deepEqual(hear(sound(1, 250)), ['stop'])
  })

  test('a written reply is read as speech, in pieces that lose nothing', ({ assert }) => {
    assert.equal(
      toSpokenText('## مواعيدك\n- **الدكتور** الساعة 5\n- [الاجتماع](https://x.test/a) 🎉\n`كود`'),
      'مواعيدك\nالدكتور الساعة 5\nالاجتماع\nكود'
    )
    const long = Array.from({ length: 12 }, (_, n) => `دي الجملة رقم ${n} وفيها 3.5 كيلو.`).join(
      ' '
    )
    const pieces = spokenPieces(long)
    assert.isAbove(pieces.length, 1)
    assert.equal(pieces.join(' '), long)
    assert.deepEqual(spokenPieces('---\n***'), [])
  })
})
