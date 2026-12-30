import { test } from '@japa/runner'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

interface TypedTextModule {
  sharedLength(shown: string, text: string): number
  nextLength(text: string, length: number, elapsedMs: number): number
}

const moduleUrl = pathToFileURL(join(process.cwd(), 'inertia/lib/typed_text.ts')).href
const { nextLength, sharedLength } = (await import(moduleUrl)) as TypedTextModule

test.group('A reply appears word after word', () => {
  test('text that came all at once appears in many small parts, within seconds', ({ assert }) => {
    const text = 'مرحبا 👋🏽 Hello. '.repeat(120)
    const seen: string[] = []
    let length = 0
    while (length < text.length) {
      length = nextLength(text, length, 32)
      seen.push(text.slice(0, length))
    }
    assert.isAbove(seen.length, 30)
    assert.isBelow(seen.length * 32, 6000)
    assert.isTrue(seen.every((part) => part.isWellFormed()))
    assert.equal(seen.at(-1), text)
  })

  test('the stored message goes on from what its draft showed', ({ assert }) => {
    assert.equal(sharedLength('Hello wor', 'Hello world'), 9)
    assert.equal(sharedLength('Let me look', 'Here it is'), 0)
  })
})
