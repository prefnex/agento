import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import Conversation from '#models/conversation'
import Task from '#models/task'
import Space from '#models/space'
import SpaceItem from '#models/space_item'
import Reminder from '#models/reminder'
import VaultFile from '#models/vault_file'
import UserKey from '#models/user_key'
import DeviceService from '#services/account/device_service'
import SpaceService from '#services/spaces/space_service'
import ActivityService from '#services/activity/activity_service'
import ActivityLog from '#models/activity_log'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Spaces HTTP Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
}

test.group('Spaces controller (K069)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC9: create, list, show, add and remove items over HTTP; guests redirect', async ({
    assert,
    client,
  }) => {
    const user = await createUser('spaces-http-ac1@test.local')
    const session = await authSessionFor(user)
    const chat = await Conversation.create({
      userId: user.id,
      kind: 'side',
      title: 'HTTP chat',
    })
    const task = await Task.create({
      userId: user.id,
      conversationId: chat.id,
      title: 'HTTP task',
      status: 'queued',
      unitsSpent: '0',
    })

    const guest = await client.get('/spaces').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')

    const created = await client
      .post('/spaces')
      .withSession(session)
      .withCsrfToken()
      .form({ name: 'رحلة دهب', description: 'كل ما يخص الدهب' })
      .redirects(0)
    created.assertStatus(302)
    const [space] = await Space.query().where('user_id', user.id)
    assert.exists(space)
    assert.equal(space.name, 'رحلة دهب')

    const list = await client.get('/spaces').withSession(session).withInertia()
    list.assertStatus(200)
    list.assertInertiaComponent('spaces/index')
    const listed = list.inertiaProps.spaces as Array<Record<string, unknown>>
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].name, 'رحلة دهب')

    const added = await client
      .post(`/spaces/${space.id}/items`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'conversation', itemId: chat.id })
      .redirects(0)
    added.assertStatus(302)
    const addedTask = await client
      .post(`/spaces/${space.id}/items`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'task', itemId: task.id })
      .redirects(0)
    addedTask.assertStatus(302)
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 2)

    const show = await client.get(`/spaces/${space.id}`).withSession(session).withInertia()
    show.assertStatus(200)
    show.assertInertiaComponent('spaces/show')
    const shown = show.inertiaProps.space as { name: string; items: Array<Record<string, unknown>> }
    assert.equal(shown.name, 'رحلة دهب')
    assert.lengthOf(shown.items, 2)
    assert.isTrue(shown.items.some((item) => item.title === 'HTTP task'))

    const removed = await client
      .post(`/spaces/${space.id}/items/remove`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'task', itemId: task.id })
      .redirects(0)
    removed.assertStatus(302)
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 1)

    const patched = await client
      .patch(`/spaces/${space.id}`)
      .withSession(session)
      .withCsrfToken()
      .form({ name: 'دهب بس' })
      .redirects(0)
    patched.assertStatus(302)
    const renamed = await Space.find(space.id)
    assert.equal(renamed?.name, 'دهب بس')
  })

  test('AC9/SPC-05 isolation: another user cannot read, update, delete, or add to my space', async ({
    assert,
    client,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const owner = await createUser('spaces-http-owner@test.local')
    const stranger = await createUser('spaces-http-stranger@test.local')
    const strangerSession = await authSessionFor(stranger)
    const chat = await Conversation.create({
      userId: owner.id,
      kind: 'side',
      title: 'Owner HTTP chat',
    })
    const task = await Task.create({
      userId: owner.id,
      conversationId: chat.id,
      title: 'Owner HTTP task',
      status: 'queued',
      unitsSpent: '0',
    })
    const space = await spaces.create(
      { userId: owner.id, via: 'dashboard' },
      { name: 'Owner HTTP space' }
    )
    await spaces.addItem({ userId: owner.id, via: 'dashboard' }, space.id, {
      itemType: 'task',
      itemId: task.id,
    })

    const show = await client.get(`/spaces/${space.id}`).withSession(strangerSession).redirects(0)
    show.assertStatus(404)

    const patched = await client
      .patch(`/spaces/${space.id}`)
      .withSession(strangerSession)
      .withCsrfToken()
      .form({ name: 'Hacked' })
      .redirects(0)
    patched.assertStatus(404)

    const deleted = await client
      .delete(`/spaces/${space.id}`)
      .withSession(strangerSession)
      .withCsrfToken()
      .redirects(0)
    deleted.assertStatus(404)

    const added = await client
      .post(`/spaces/${space.id}/items`)
      .withSession(strangerSession)
      .withCsrfToken()
      .form({ itemType: 'conversation', itemId: chat.id })
      .redirects(0)
    added.assertStatus(404)

    assert.exists(await Space.find(space.id))
    const surviving = await Space.find(space.id)
    assert.equal(surviving?.name, 'Owner HTTP space')
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 1)
  })

  test("AC3/OVR-24 over HTTP: adding another user's item is refused and persists nothing", async ({
    assert,
    client,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const owner = await createUser('spaces-http-item-owner@test.local')
    const actor = await createUser('spaces-http-item-actor@test.local')
    const session = await authSessionFor(actor)
    const foreignChat = await Conversation.create({
      userId: owner.id,
      kind: 'side',
      title: 'Foreign chat',
    })
    const mine = await spaces.create({ userId: actor.id, via: 'dashboard' }, { name: 'Mine' })

    const response = await client
      .post(`/spaces/${mine.id}/items`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'conversation', itemId: foreignChat.id })
      .redirects(0)
    response.assertStatus(302)
    assert.lengthOf(await SpaceItem.query().where('space_id', mine.id), 0)

    // Unknown item ids refuse the same way (existence hiding).
    const missing = await client
      .post(`/spaces/${mine.id}/items`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'conversation', itemId: randomUUID() })
      .redirects(0)
    missing.assertStatus(302)
    assert.lengthOf(await SpaceItem.query().where('space_id', mine.id), 0)
  })

  test('validation: blank name and unknown item type are rejected', async ({ assert, client }) => {
    const user = await createUser('spaces-http-validation@test.local')
    const session = await authSessionFor(user)

    const blank = await client
      .post('/spaces')
      .withSession(session)
      .withCsrfToken()
      .form({ name: '   ' })
      .redirects(0)
    blank.assertStatus(302)
    assert.lengthOf(await Space.query().where('user_id', user.id), 0)

    const spaces = await app.container.make(SpaceService)
    const space = await spaces.create({ userId: user.id, via: 'dashboard' }, { name: 'Valid' })
    const badType = await client
      .post(`/spaces/${space.id}/items`)
      .withSession(session)
      .withCsrfToken()
      .form({ itemType: 'payment', itemId: randomUUID() })
      .redirects(0)
    badType.assertStatus(302)
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)
  })

  test('AC3: PATCH with an empty body is refused typed and leaves the space unchanged', async ({
    assert,
    client,
  }) => {
    const user = await createUser('spaces-http-empty-patch@test.local')
    const session = await authSessionFor(user)
    const spaces = await app.container.make(SpaceService)
    const space = await spaces.create({ userId: user.id, via: 'dashboard' }, { name: 'Unchanged' })

    const response = await client
      .patch(`/spaces/${space.id}`)
      .withSession(session)
      .withCsrfToken()
      .form({})
      .redirects(0)
    // Typed refusal (422 domain exception) flashes back; no 500.
    response.assertStatus(302)
    const reloaded = await Space.find(space.id)
    assert.equal(reloaded?.name, 'Unchanged')
  })

  test('K071 props: list shows only my spaces with counts; show candidates are my ungrouped items', async ({
    assert,
    client,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const owner = await createUser('spaces-k071-props@test.local')
    const stranger = await createUser('spaces-k071-stranger@test.local')
    const session = await authSessionFor(owner)
    const ownerActor = { userId: owner.id, via: 'dashboard' as const }
    const chat = await Conversation.create({ userId: owner.id, kind: 'side', title: 'Props chat' })
    const groupedChat = await Conversation.create({
      userId: owner.id,
      kind: 'side',
      title: 'Grouped chat',
    })
    const foreignChat = await Conversation.create({
      userId: stranger.id,
      kind: 'side',
      title: 'Foreign chat',
    })
    const task = await Task.create({
      userId: owner.id,
      conversationId: chat.id,
      title: 'Props task',
      status: 'queued',
      unitsSpent: '0',
    })
    const reminder = await Reminder.create({
      userId: owner.id,
      approvalId: null,
      body: 'Props reminder',
      kind: 'self',
      status: 'active',
      recurrence: null,
      timezone: 'UTC',
      nextFireAt: null,
      snoozedUntil: null,
      conversationId: null,
    })
    const key = await UserKey.create({
      userId: owner.id,
      keyProvider: 'test',
      masterKeyRef: null,
      wrappedKey: Buffer.alloc(32, 7),
      nonce: Buffer.alloc(24, 3),
      status: 'active',
      version: 1,
    })
    const file = await VaultFile.create({
      userId: owner.id,
      userKeyId: key.id,
      folderId: null,
      backendId: null,
      locationId: null,
      name: 'props.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      storageKey: `spaces-k071-${randomUUID()}`,
      wrappedFileKey: Buffer.alloc(72, 9),
      origin: 'user',
      status: 'available',
      understandingStatus: 'ready',
      summaryEncrypted: null,
      deletedAt: null,
      draftExpiresAt: null,
    })
    const mine = await spaces.create(ownerActor, { name: 'Props space' })
    await spaces.addItem(ownerActor, mine.id, {
      itemType: 'conversation',
      itemId: groupedChat.id,
    })
    await spaces.create({ userId: stranger.id, via: 'dashboard' }, { name: 'Foreign space' })

    const list = await client.get('/spaces').withSession(session).withInertia()
    list.assertStatus(200)
    const listed = list.inertiaProps.spaces as Array<Record<string, unknown>>
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].name, 'Props space')
    assert.equal(listed[0].itemCount, 1)

    const show = await client.get(`/spaces/${mine.id}`).withSession(session).withInertia()
    show.assertStatus(200)
    const shown = show.inertiaProps.space as {
      itemCount: number
      items: Array<Record<string, unknown>>
      candidates: Array<Record<string, unknown>>
    }
    assert.equal(shown.itemCount, 1)
    assert.lengthOf(shown.items, 1)
    const candidateIds = new Set(shown.candidates.map((candidate) => candidate.itemId))
    assert.isTrue(candidateIds.has(chat.id))
    assert.isTrue(candidateIds.has(task.id))
    assert.isTrue(candidateIds.has(reminder.id))
    assert.isTrue(candidateIds.has(file.id))
    assert.isFalse(candidateIds.has(groupedChat.id))
    assert.isFalse(candidateIds.has(foreignChat.id))
  })

  test('K071: POST chats starts a grouped side chat; the chat header carries its spaces', async ({
    assert,
    client,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const owner = await createUser('spaces-k071-sidechat@test.local')
    const session = await authSessionFor(owner)
    const space = await spaces.create(
      { userId: owner.id, via: 'dashboard' },
      { name: 'Side chat space' }
    )

    const started = await client
      .post(`/spaces/${space.id}/chats`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    started.assertStatus(302)
    const [item] = await SpaceItem.query().where('space_id', space.id)
    assert.exists(item)
    assert.equal(item.itemType, 'conversation')
    started.assertHeader('location', `/chats/${item.itemId}`)
    const created = await Conversation.find(item.itemId)
    assert.equal(created?.kind, 'side')
    const activity = await ActivityLog.query()
      .where('user_id', owner.id)
      .where('action', 'space.item_added')
    assert.lengthOf(activity, 1)

    const chatPage = await client.get(`/chats/${item.itemId}`).withSession(session).withInertia()
    chatPage.assertStatus(200)
    const conversation = chatPage.inertiaProps.conversation as {
      spaces: Array<{ id: string; name: string }>
    }
    assert.deepEqual(conversation.spaces, [{ id: space.id, name: 'Side chat space' }])

    const plain = await Conversation.create({
      userId: owner.id,
      kind: 'side',
      title: 'Plain chat',
    })
    const plainPage = await client.get(`/chats/${plain.id}`).withSession(session).withInertia()
    const plainConversation = plainPage.inertiaProps.conversation as {
      spaces: Array<{ id: string; name: string }>
    }
    assert.deepEqual(plainConversation.spaces, [])
  })

  test('K071 P2 atomicity: a grouping failure rolls back the new side chat', async ({
    assert,
    client,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const owner = await createUser('spaces-k071-atomic@test.local')
    const session = await authSessionFor(owner)
    const space = await spaces.create(
      { userId: owner.id, via: 'dashboard' },
      { name: 'Atomic space' }
    )
    const realActivity = await app.container.make(ActivityService)
    class FailingActivity {
      async append(): Promise<never> {
        throw new Error('forced grouping failure (K071 atomicity test)')
      }
    }
    app.container.swap(ActivityService, () => new FailingActivity() as unknown as ActivityService)
    try {
      const started = await client
        .post(`/spaces/${space.id}/chats`)
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
      started.assertStatus(500)
    } finally {
      app.container.swap(ActivityService, () => realActivity)
    }
    assert.lengthOf(await Conversation.query().where('user_id', owner.id), 0)
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)
  })
})
