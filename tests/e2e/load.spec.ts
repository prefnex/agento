import { test } from '@japa/runner'
import { admin, person } from './people.js'
import { Stack, until } from './stack.js'

const USERS = 20
const STREAMS_PER_USER = 5
/**
 * From sending a message to the first words of its reply. Two seconds of it
 * are the wait for more messages; the rest depends on the machine, so this
 * only catches a stuck queue.
 */
const FIRST_EVENT_LIMIT_MS = 15_000

const stack = new Stack()

test.group('E2E load (K103)', (group) => {
  group.setup(async () => {
    await admin()
    await stack.start()
    return () => stack.close()
  })

  test('100 streams and 20 users sending at once: no error, and each sees only their own', async ({
    assert,
  }) => {
    const people = await Promise.all(
      Array.from({ length: USERS }, async (_, index) => {
        const name = `load-${index}`
        const first = await person(stack, name)
        const others = Array.from({ length: STREAMS_PER_USER - 1 }, () => person(stack, name))
        return [first, ...(await Promise.all(others))]
      })
    )
    await Promise.all(people.flat().map((app) => app.connect()))

    const waits = await Promise.all(
      people.map(async (devices, index) => {
        const [app] = devices
        const chat = await app.mainConversation()
        const words = `You asked me to say WORD-${index}-END`
        const sentAt = performance.now()
        await app.send(chat, `say WORD-${index}-END`)
        await app.reply(chat, words, 40_000)
        await until('every device to hear it', () => {
          return devices.every(({ events }) => {
            return events.some(({ type }) => type === 'conversation.changed')
          })
        })
        for (const device of devices) {
          for (const { type, conversationId, text } of device.events) {
            // These two are about the assistant, not about a conversation.
            if (type === 'assistant.changed' || type === 'assistant.expression') continue
            assert.equal(conversationId, chat)
            if (text) assert.isTrue(words.startsWith(text.trim()), text)
          }
        }
        const first = app.events.find(({ type }) => type === 'conversation.draft')
        return first!.at - sentAt
      })
    )
    assert.isTrue(people.flat().every(({ isLive }) => isLive))
    waits.sort((a, b) => a - b)
    const [median, slowest] = [waits[USERS / 2], waits.at(-1)!].map(Math.round)
    console.log(`first event after sending: median ${median} ms, slowest ${slowest} ms`)
    assert.isBelow(slowest, FIRST_EVENT_LIMIT_MS)
    await Promise.all(people.flat().map((app) => app.disconnect()))
  })
})
