import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import ActivityEntry from '#models/activity_log'
import { admin, exchanged, ONE_EXCHANGE, person, PASSWORD } from './people.js'
import { Stack, until } from './stack.js'

const stack = new Stack()

test.group('E2E resilience (K103)', (group) => {
  group.setup(async () => {
    await admin()
    await stack.start()
    return () => stack.close()
  })

  test('two devices see one reply; signing one out closes only its stream', async ({ assert }) => {
    const laptop = await person(stack, 'devices')
    const phone = await person(stack, 'devices')
    await Promise.all([laptop.connect(), phone.connect()])
    const chat = await laptop.mainConversation()
    await laptop.send(chat, 'count slowly')
    await laptop.reply(chat, 'n20')
    for (const device of [laptop, phone]) assert.isNotEmpty(device.drafts(chat))
    assert.deepEqual(laptop.drafts(chat), phone.drafts(chat))

    await laptop.ok('post', '/auth/reauth', { password: PASSWORD })
    const { devices } = await laptop.ok('get', '/settings/security')
    const other = devices.find(({ isCurrent }: { isCurrent: boolean }) => !isCurrent)
    await laptop.ok('delete', `/settings/security/devices/${other.id}`)
    await until('the stream of the signed-out device to close', () => !phone.isLive, 60_000)
    assert.isTrue(laptop.isLive)
    const refused = await phone.request('get', '/me')
    assert.equal(refused.status, 401)
    const entries = await ActivityEntry.query().where('userId', laptop.userId)
    assert.isTrue(entries.some(({ action }) => action.includes('device')))
  }).timeout(100_000)

  test('a dropped connection and a repeated send give one message and one whole reply', async ({
    assert,
  }) => {
    const app = await person(stack, 'network')
    await app.connect()
    const chat = await app.mainConversation()
    const id = randomUUID()
    await app.send(chat, 'count slowly', id)
    await until('the first words', () => app.drafts(chat).some(Boolean))
    await app.disconnect()
    await Promise.all([app.send(chat, 'count slowly', id), app.send(chat, 'count slowly', id)])
    await app.connect()
    await app.reply(chat, 'n20')
    await app.send(chat, 'count slowly', id)
    assert.deepEqual(await exchanged(app, chat), ONE_EXCHANGE)
  })

  test('the web process restarts with streams open and nothing is lost', async ({ assert }) => {
    const app = await person(stack, 'web-restart')
    await app.connect()
    const chat = await app.mainConversation()
    await app.send(chat, 'count slowly')
    await until('the first words', () => app.drafts(chat).some(Boolean))
    const stoppingAt = performance.now()
    await stack.stop('web')
    assert.isBelow(performance.now() - stoppingAt, 8000, 'open streams do not hold the server')
    await until('the stream to end', () => !app.isLive)
    await stack.startWeb()
    await app.connect()
    await app.reply(chat, 'n20')
    assert.deepEqual(await exchanged(app, chat), ONE_EXCHANGE)
  }).timeout(100_000)

  test('the worker restarts mid-reply and the reply still arrives, once', async ({ assert }) => {
    const app = await person(stack, 'worker-restart')
    await app.connect()
    const chat = await app.mainConversation()
    await app.send(chat, 'count slowly')
    await until('the first words', () => app.drafts(chat).some(Boolean))
    await stack.stop('worker')
    await stack.startWorker()
    await app.reply(chat, 'n20', 60_000)
    assert.deepEqual(await exchanged(app, chat), ONE_EXCHANGE)
  }).timeout(100_000)
})
