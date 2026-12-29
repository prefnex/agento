import { test } from '@japa/runner'
import { admin, exchanged, ONE_EXCHANGE, person } from './people.js'
import { Stack, until } from './stack.js'

const stack = new Stack()

test.group('E2E crash (K103)', (group) => {
  group.setup(async () => {
    await admin()
    await stack.start()
    return () => stack.close()
  })

  // The queue notices a dead worker after 30 seconds, and its lock on the
  // conversation ends after 60.
  test('a worker that dies mid-reply loses no message', async ({ assert }) => {
    const app = await person(stack, 'worker-crash')
    await app.connect()
    const chat = await app.mainConversation()
    await app.send(chat, 'count slowly')
    await until('the first words', () => app.drafts(chat).some(Boolean))
    await stack.stop('worker', 'SIGKILL')
    await stack.startWorker()
    await app.reply(chat, 'n20', 150_000)
    assert.deepEqual(await exchanged(app, chat), ONE_EXCHANGE)
  }).timeout(200_000)
})
