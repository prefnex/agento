import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const NOW = 1_800_000_000_000
const NEVER = Number.NEGATIVE_INFINITY

interface MoveModule {
  POKE_MS: number
  DIVE_MS: number
  HOP_MS: number
  resolveMove: (signals: Record<string, number | boolean>, now: number) => string | null
}
const rules = async () =>
  (await import(
    pathToFileURL(join(process.cwd(), 'inertia/lib/composer_move.ts')).href
  )) as MoveModule

test.group('The face on the message box (ACC-48)', () => {
  test('each signal gives its move, and the more important one wins', async ({ assert }) => {
    const { resolveMove } = await rules()
    const show = (patch: Record<string, number | boolean>) =>
      resolveMove(
        {
          paused: false,
          working: false,
          typedAt: NEVER,
          sentAt: NEVER,
          pokedAt: NEVER,
          arrivedAt: NEVER,
          asleep: false,
          ...patch,
        },
        NOW
      )
    const just = NOW - 100

    assert.isNull(show({}))
    assert.equal(show({ asleep: true }), 'rest')
    assert.equal(show({ arrivedAt: just }), 'hop')
    assert.equal(show({ working: true, arrivedAt: just }), 'juggle')
    assert.equal(show({ typedAt: just, working: true, asleep: true }), 'type')
    assert.equal(show({ pokedAt: just, typedAt: just }), 'poke')
    assert.equal(show({ sentAt: just, pokedAt: just, working: true }), 'dive')
    assert.isNull(show({ paused: true, sentAt: just, working: true }))
  })

  test('a move that plays once lasts as long in the styles, and ends at rest', async ({
    assert,
  }) => {
    const { POKE_MS, DIVE_MS, HOP_MS } = await rules()
    const css = await readFile(join(process.cwd(), 'inertia/css/app.css'), 'utf8')
    for (const [name, ms] of [
      ['face-wobble', POKE_MS],
      ['face-dive', DIVE_MS],
      ['face-cross', DIVE_MS],
      ['face-hop', HOP_MS],
    ] as const) {
      assert.include(css, `animation: ${name} ${ms / 1000}s `)
      const frames = css.slice(css.indexOf(`@keyframes ${name} `)).split('@keyframes')[1]
      assert.match(frames, /(100%|78%) \{ transform: none; \}/)
    }
  })
})
