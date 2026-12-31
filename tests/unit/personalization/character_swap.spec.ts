import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type Head = { x: number; y: number; turn: number; width: number; height: number }
interface SwapModule {
  SWAP_MS: number
  headOfPose: (pose: number[], zoom: number) => Head
  closeLoop: (head: Head, first: Head, last: Head, frame: number, frames: number) => Head
  swapSteps: (
    ms: number,
    lowers: boolean
  ) => { lowered: number; camera: number; raised: number; isOver: boolean }
}

const SCALE = [10, 10, 1000, 1000, 1000, 10, 10, 10, 10, 10, 10, 1000]
const rules = async () =>
  (await import(
    pathToFileURL(join(process.cwd(), 'inertia/lib/character_swap.ts')).href
  )) as SwapModule

test.group('Assistant character transitions (ACC-36)', () => {
  test('a clip that repeats has no jump at the seam, nor on the way to it', async ({ assert }) => {
    const { headOfPose, closeLoop } = await rules()
    const file = await readFile(join(process.cwd(), 'inertia/assets/assistant/poses.json'), 'utf8')
    const clips = JSON.parse(file) as Record<string, number[]>
    const apart = (a: Head, b: Head) => Math.hypot(a.x - b.x, a.y - b.y)

    for (const [name, values] of Object.entries(clips)) {
      if (name === 'codingIntro') continue
      const heads = Array.from({ length: values.length / 12 }, (_, frame) =>
        headOfPose(
          SCALE.map((scale, index) => values[frame * 12 + index] / scale),
          1
        )
      )
      const led = heads.map((head, frame) =>
        closeLoop(head, heads[0], heads.at(-1)!, frame, heads.length)
      )
      const largest = (all: Head[]) =>
        Math.max(...all.slice(1).map((head, index) => apart(head, all[index])))
      assert.isBelow(apart(led.at(-1)!, led[0]), 0.01, `${name}: seam`)
      assert.isAtMost(largest(led), Math.max(largest(heads), 1) + 0.5, `${name}: way there`)
    }
  })

  test('the hand comes up after the camera, and goes down before it', async ({ assert }) => {
    const { swapSteps, SWAP_MS } = await rules()
    for (const lowers of [true, false]) {
      for (let ms = 0; ms <= SWAP_MS; ms += 10) {
        const { lowered, camera, raised } = swapSteps(ms, lowers)
        if (raised > 0) assert.equal(camera, 1)
        if (camera > 0) assert.equal(lowered, 1)
      }
      assert.deepEqual(swapSteps(SWAP_MS, lowers), {
        lowered: 1,
        camera: 1,
        raised: 1,
        isOver: true,
      })
    }
    assert.isAtMost(SWAP_MS, 500)
  })
})
