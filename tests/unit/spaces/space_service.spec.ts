import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import Conversation from '#models/conversation'
import Task from '#models/task'
import Goal from '#models/goal'
import Reminder from '#models/reminder'
import Monitor from '#models/monitor'
import VaultFile from '#models/vault_file'
import UserKey from '#models/user_key'
import Space from '#models/space'
import SpaceItem from '#models/space_item'
import ActivityLog from '#models/activity_log'
import SpaceService from '#services/spaces/space_service'
import VaultService from '#services/vault/vault_service'
import ConversationService from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import ResourceLimits from '#contracts/extensions/resource_limits'
import { cleanupOrphanSpaceItemsJob } from '#jobs/spaces/cleanup_orphan_space_items_job'
import SpaceNotFoundException from '#exceptions/spaces/space_not_found_exception'
import SpaceCapExceededException from '#exceptions/spaces/space_cap_exceeded_exception'
import InvalidSpaceRequestException from '#exceptions/spaces/invalid_space_request_exception'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Spaces Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function makeConversation(user: User, title: string): Promise<Conversation> {
  return Conversation.create({ userId: user.id, kind: 'side', title })
}

async function makeTask(user: User, conversationId: string, title: string): Promise<Task> {
  return Task.create({
    userId: user.id,
    conversationId,
    title,
    status: 'queued',
    unitsSpent: '0',
  })
}

async function makeVaultFile(
  user: User,
  name: string,
  extra: Partial<{ status: string; deletedAt: DateTime }> = {}
): Promise<VaultFile> {
  const key = await UserKey.create({
    userId: user.id,
    keyProvider: 'test',
    masterKeyRef: null,
    wrappedKey: Buffer.alloc(32, 7),
    nonce: Buffer.alloc(24, 3),
    status: 'active',
    version: 1,
  })
  return VaultFile.create({
    userId: user.id,
    userKeyId: key.id,
    folderId: null,
    backendId: null,
    locationId: null,
    name,
    mimeType: 'application/pdf',
    sizeBytes: 4321,
    storageKey: `space-test-${randomUUID()}`,
    wrappedFileKey: Buffer.alloc(72, 9),
    origin: 'user',
    status: extra.status ?? 'available',
    understandingStatus: 'ready',
    summaryEncrypted: null,
    deletedAt: extra.deletedAt ?? null,
    draftExpiresAt: null,
  })
}

async function makeGoal(user: User, title: string): Promise<Goal> {
  return Goal.create({
    userId: user.id,
    categoryId: null,
    title,
    status: 'active',
    progressPercent: 10,
    reportEvery: '7 days',
    nextReportAt: null,
  })
}

async function makeReminder(user: User, body: string): Promise<Reminder> {
  return Reminder.create({
    userId: user.id,
    approvalId: null,
    body,
    kind: 'self',
    status: 'active',
    recurrence: null,
    timezone: 'UTC',
    nextFireAt: null,
    snoozedUntil: null,
    conversationId: null,
  })
}

async function makeMonitor(user: User): Promise<Monitor> {
  return Monitor.create({
    userId: user.id,
    kind: 'date',
    condition: { label: 'دهب watch' },
    connectionId: null,
    targetUrl: null,
    checkEvery: '1 day',
    nextCheckAt: null,
    endsAt: null,
    lastStateHash: null,
    lastStateText: null,
    expiryAskedAt: null,
    standingApprovalId: null,
    status: 'active',
    stoppedReason: null,
  })
}

test.group('SpaceService (K069)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/SPC-01+02: creates "رحلة دهب" and groups a vault file, a side conversation, and a task by reference', async ({
    assert,
  }) => {
    const service = await app.container.make(SpaceService)
    const user = await makeUser('spaces-ac1@test.local')
    const file = await makeVaultFile(user, 'دهب-فاتورة.pdf')
    const chat = await makeConversation(user, 'سعر الدهب النهارده')
    const task = await makeTask(user, chat.id, 'شراء الدهب')

    const space = await service.create(actorFor(user), {
      name: 'رحلة دهب',
      description: 'كل ما يخص شراء الدهب',
    })
    assert.equal(space.name, 'رحلة دهب')
    assert.equal(space.description, 'كل ما يخص شراء الدهب')

    await service.addItem(actorFor(user), space.id, { itemType: 'vault_file', itemId: file.id })
    await service.addItem(actorFor(user), space.id, {
      itemType: 'conversation',
      itemId: chat.id,
    })
    await service.addItem(actorFor(user), space.id, { itemType: 'task', itemId: task.id })

    assert.equal(
      await SpaceItem.query()
        .where('space_id', space.id)
        .count('* as t')
        .then((r) => Number(r[0].$extras.t)),
      3
    )

    // Descriptors are metadata only — never bytes, keys, or summaries.
    const descriptors = await service.descriptorsForSpace(actorFor(user), space.id)
    assert.lengthOf(descriptors, 3)
    const byType = Object.fromEntries(descriptors.map((d) => [d.itemType, d]))
    assert.equal(byType.vault_file.title, 'دهب-فاتورة.pdf')
    assert.equal(byType.vault_file.status, 'available')
    assert.equal(byType.conversation.title, 'سعر الدهب النهارده')
    assert.equal(byType.task.title, 'شراء الدهب')
    assert.equal(byType.task.status, 'queued')
    const serialized = JSON.stringify(descriptors)
    assert.notInclude(serialized, 'storageKey')
    assert.notInclude(serialized, 'wrappedFileKey')
    assert.notInclude(serialized, 'summaryEncrypted')
  })

  test('AC2/SPC-02: the same item sits in two spaces; a duplicate add is a no-op success', async ({
    assert,
  }) => {
    const service = await app.container.make(SpaceService)
    const user = await makeUser('spaces-ac2@test.local')
    const chat = await makeConversation(user, 'Shared chat')
    const task = await makeTask(user, chat.id, 'Shared task')
    const first = await service.create(actorFor(user), { name: 'One' })
    const second = await service.create(actorFor(user), { name: 'Two' })

    const added = await service.addItem(actorFor(user), first.id, {
      itemType: 'task',
      itemId: task.id,
    })
    assert.isTrue(added.inserted)
    await service.addItem(actorFor(user), second.id, { itemType: 'task', itemId: task.id })

    const duplicate = await service.addItem(actorFor(user), first.id, {
      itemType: 'task',
      itemId: task.id,
    })
    assert.isFalse(duplicate.inserted)
    assert.equal(duplicate.item.id, added.item.id)

    assert.lengthOf(await SpaceItem.query().where('item_id', task.id), 2)
    // The grouped row itself is untouched by grouping.
    assert.exists(await Task.find(task.id))
  })

  test("AC3/OVR-24+SPC-05: another user's item or space is refused typed", async ({ assert }) => {
    const service = await app.container.make(SpaceService)
    const owner = await makeUser('spaces-owner@test.local')
    const stranger = await makeUser('spaces-stranger@test.local')
    const ownerChat = await makeConversation(owner, 'Owner chat')
    const ownerTask = await makeTask(owner, ownerChat.id, 'Owner task')
    const ownerSpace = await service.create(actorFor(owner), { name: 'Owner space' })
    const strangerSpace = await service.create(actorFor(stranger), { name: 'Stranger space' })

    // Stranger's item into my space: typed refusal, nothing persisted.
    await assert.rejects(
      () =>
        service.addItem(actorFor(stranger), strangerSpace.id, {
          itemType: 'task',
          itemId: ownerTask.id,
        }),
      InvalidSpaceRequestException
    )
    assert.lengthOf(await SpaceItem.query().where('space_id', strangerSpace.id), 0)

    // My item into a stranger's space: the space reads as missing.
    await assert.rejects(
      () =>
        service.addItem(actorFor(stranger), ownerSpace.id, {
          itemType: 'task',
          itemId: ownerTask.id,
        }),
      SpaceNotFoundException
    )

    // Foreign space reads/updates/deletes 404 (existence hiding).
    await assert.rejects(
      () => service.getForUser(stranger.id, ownerSpace.id),
      SpaceNotFoundException
    )
    await assert.rejects(
      () => service.update(actorFor(stranger), ownerSpace.id, { name: 'Hacked' }),
      SpaceNotFoundException
    )
    await assert.rejects(
      () => service.delete(actorFor(stranger), ownerSpace.id),
      SpaceNotFoundException
    )
    assert.exists(await Space.find(ownerSpace.id))
  })

  test('AC4/SPC-06: creating beyond maxSpaces refuses typed; null cap is unlimited', async ({
    assert,
    cleanup,
  }) => {
    const user = await makeUser('spaces-cap@test.local')
    const capped = new (class extends ResourceLimits {
      async forActor() {
        return {
          maxParallelTasks: null,
          maxMonitors: null,
          maxStorageBytes: null,
          activityLogRetentionDays: null,
          maxSpaces: 1,
        }
      }
    })()
    app.container.swap(ResourceLimits, () => capped)
    cleanup(() => app.container.restore(ResourceLimits))
    const service = await app.container.make(SpaceService)

    await service.create(actorFor(user), { name: 'First' })
    const error = await service.create(actorFor(user), { name: 'Second' }).then(
      () => null,
      (caught: unknown) => caught
    )
    assert.instanceOf(error, SpaceCapExceededException)
    assert.equal((error as SpaceCapExceededException).limit, 1)
    assert.equal(
      await Space.query()
        .where('user_id', user.id)
        .count('* as t')
        .then((r) => Number(r[0].$extras.t)),
      1
    )

    // Unlimited (the core default) never refuses.
    app.container.restore(ResourceLimits)
    const unlimited = await app.container.make(SpaceService)
    await unlimited.create(actorFor(user), { name: 'Second unlimited' })
    await unlimited.create(actorFor(user), { name: 'Third unlimited' })
    const total = await Space.query()
      .where('user_id', user.id)
      .count('* as t')
      .then((r) => Number(r[0].$extras.t))
    assert.equal(total, 3)
  })

  test('AC5/SPC-04: deleting a space leaves the file, chat, and task existing and usable', async ({
    assert,
  }) => {
    const service = await app.container.make(SpaceService)
    const user = await makeUser('spaces-delete@test.local')
    const file = await makeVaultFile(user, 'keep.pdf')
    const chat = await makeConversation(user, 'Keep chat')
    const task = await makeTask(user, chat.id, 'Keep task')
    const space = await service.create(actorFor(user), { name: 'To delete' })
    await service.addItem(actorFor(user), space.id, { itemType: 'vault_file', itemId: file.id })
    await service.addItem(actorFor(user), space.id, { itemType: 'conversation', itemId: chat.id })
    await service.addItem(actorFor(user), space.id, { itemType: 'task', itemId: task.id })

    await service.delete(actorFor(user), space.id)

    assert.isNull(await Space.find(space.id))
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)
    assert.exists(await VaultFile.find(file.id))
    assert.exists(await Conversation.find(chat.id))
    assert.exists(await Task.find(task.id))
  })

  test('AC6/§7.2: vault trash keeps the membership; purge removes it in the same transaction', async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const vault = await app.container.make(VaultService)
    const user = await makeUser('spaces-vault-hook@test.local')
    // `missing` purges row-only (no backend byte delete) in purgeOne.
    const file = await makeVaultFile(user, 'hook.pdf', { status: 'missing' })
    const space = await spaces.create(actorFor(user), { name: 'Hook space' })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'vault_file', itemId: file.id })

    await vault.trashFile(actorFor(user), file.id)
    assert.lengthOf(await SpaceItem.query().where('item_id', file.id), 1)

    await VaultFile.query()
      .where('id', file.id)
      .update({ deletedAt: DateTime.now().minus({ days: 31 }).toJSDate() })
    const purged = await vault.purgeExpired()
    assert.isAtLeast(purged.trashed, 1)
    assert.isNull(await VaultFile.find(file.id))
    assert.lengthOf(await SpaceItem.query().where('item_id', file.id), 0)
  })

  test('AC6/§7.2: permanent conversation deletion removes memberships; archive keeps them', async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const conversations = await app.container.make(ConversationService)
    const goals = await app.container.make(GoalService)
    const user = await makeUser('spaces-conv-hook@test.local')
    const temporary = await conversations.createTemporaryConversation(actorFor(user), {
      title: 'Temp chat',
    })
    const goal = await makeGoal(user, 'Goal kept')
    const space = await spaces.create(actorFor(user), { name: 'Hook space' })
    await spaces.addItem(actorFor(user), space.id, {
      itemType: 'conversation',
      itemId: temporary.id,
    })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'goal', itemId: goal.id })

    // Soft state: archiving the goal keeps the grouping valid.
    await goals.archiveGoal(actorFor(user), goal.id)
    assert.lengthOf(await SpaceItem.query().where('item_id', goal.id), 1)

    // Permanent: purging the temporary chat drops its rows at once.
    await conversations.purgeTemporaryConversation(user.id, temporary.id)
    assert.lengthOf(await SpaceItem.query().where('item_id', temporary.id), 0)
    assert.lengthOf(await SpaceItem.query().where('item_id', goal.id), 1)

    // Bulk permanent delete (erasure path) does the same in-tx.
    const side = await makeConversation(user, 'Side to erase')
    await spaces.addItem(actorFor(user), space.id, { itemType: 'conversation', itemId: side.id })
    await db.transaction(async (trx) =>
      conversations.deleteConversationsInTransaction(user.id, [side.id], trx)
    )
    assert.lengthOf(await SpaceItem.query().where('item_id', side.id), 0)
  })

  test('AC6/§7.2: removeItemByReference in the owner transaction clears task/reminder/monitor rows', async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-ref-hook@test.local')
    const chat = await makeConversation(user, 'Ref chat')
    const task = await makeTask(user, chat.id, 'Ref task')
    const reminder = await makeReminder(user, 'Ref reminder')
    const monitor = await makeMonitor(user)
    const space = await spaces.create(actorFor(user), { name: 'Ref space' })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'task', itemId: task.id })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'reminder', itemId: reminder.id })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'monitor', itemId: monitor.id })

    await db.transaction(async (trx) => {
      await Task.query({ client: trx }).where('id', task.id).delete()
      await spaces.removeItemByReference('task', task.id, trx)
      await Reminder.query({ client: trx }).where('id', reminder.id).delete()
      await spaces.removeItemByReference('reminder', reminder.id, trx)
      await Monitor.query({ client: trx }).where('id', monitor.id).delete()
      await spaces.removeItemByReference('monitor', monitor.id, trx)
    })

    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)
  })

  test('AC7: purgeOrphans (and the weekly job) removes rows whose items are gone only', async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-orphan@test.local')
    const chat = await makeConversation(user, 'Alive chat')
    const space = await spaces.create(actorFor(user), { name: 'Orphan space' })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'conversation', itemId: chat.id })

    const orphan = await SpaceItem.create({
      userId: user.id,
      spaceId: space.id,
      itemType: 'task',
      itemId: randomUUID(),
      addedAt: DateTime.now(),
    })

    const removed = await spaces.purgeOrphans()
    assert.equal(removed, 1)
    assert.isNull(await SpaceItem.find(orphan.id))
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 1)

    // The registered weekly job runs the same sweep to completion.
    await cleanupOrphanSpaceItemsJob.handle({}, { version: 1 })
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 1)
  })

  test('AC8/LOG-02: every mutating use case appends its activity entry', async ({ assert }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-activity@test.local')
    const chat = await makeConversation(user, 'Activity chat')
    const space = await spaces.create(actorFor(user), { name: 'Logged space' })
    await spaces.update(actorFor(user), space.id, { name: 'Renamed space' })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'conversation', itemId: chat.id })
    await spaces.removeItem(actorFor(user), space.id, {
      itemType: 'conversation',
      itemId: chat.id,
    })
    await spaces.delete(actorFor(user), space.id)

    const logRows = await ActivityLog.query()
      .where('user_id', user.id)
      .orderBy('occurred_at', 'asc')
    const actions = logRows.map((row) => row.action).filter((action) => action.startsWith('space.'))
    assert.deepEqual(actions, [
      'space.created',
      'space.updated',
      'space.item_added',
      'space.item_removed',
      'space.deleted',
    ])
  })

  test('update/remove happy paths and invalid item type refusal', async ({ assert }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-misc@test.local')
    const chat = await makeConversation(user, 'Misc chat')
    const space = await spaces.create(actorFor(user), { name: 'Misc', description: 'before' })

    const updated = await spaces.update(actorFor(user), space.id, {
      name: 'Misc renamed',
      description: null,
    })
    assert.equal(updated.name, 'Misc renamed')
    assert.isNull(updated.description)

    await assert.rejects(
      () => spaces.addItem(actorFor(user), space.id, { itemType: 'payment', itemId: chat.id }),
      InvalidSpaceRequestException
    )
    await assert.rejects(
      () => spaces.create(actorFor(user), { name: '   ' }),
      InvalidSpaceRequestException
    )

    await spaces.addItem(actorFor(user), space.id, { itemType: 'conversation', itemId: chat.id })
    assert.isTrue(
      await spaces.removeItem(actorFor(user), space.id, {
        itemType: 'conversation',
        itemId: chat.id,
      })
    )
    // Removing an absent membership is a no-op success.
    assert.isFalse(
      await spaces.removeItem(actorFor(user), space.id, {
        itemType: 'conversation',
        itemId: chat.id,
      })
    )
  })

  test("erasure wipe removes the user's spaces (and memberships) only", async ({ assert }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-erasure@test.local')
    const other = await makeUser('spaces-erasure-other@test.local')
    const chat = await makeConversation(user, 'Erase chat')
    const otherChat = await makeConversation(other, 'Other chat')
    const mine = await spaces.create(actorFor(user), { name: 'Mine' })
    await spaces.addItem(actorFor(user), mine.id, { itemType: 'conversation', itemId: chat.id })
    const theirs = await spaces.create(actorFor(other), { name: 'Theirs' })
    await spaces.addItem(actorFor(other), theirs.id, {
      itemType: 'conversation',
      itemId: otherChat.id,
    })

    await db.transaction(async (trx) => spaces.deleteAllForUserInTransaction(user.id, trx))

    assert.isNull(await Space.find(mine.id))
    assert.lengthOf(await SpaceItem.query().where('user_id', user.id), 0)
    assert.exists(await Space.find(theirs.id))
    assert.lengthOf(await SpaceItem.query().where('user_id', other.id), 1)
  })

  test("AC6/§7.2: permanently deleting a conversation also drops its tasks' memberships (cascade)", async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('spaces-task-cascade@test.local')
    const chat = await makeConversation(user, 'Cascade chat')
    const task = await makeTask(user, chat.id, 'Cascade task')
    const space = await spaces.create(actorFor(user), { name: 'Cascade space' })
    await spaces.addItem(actorFor(user), space.id, {
      itemType: 'conversation',
      itemId: chat.id,
    })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'task', itemId: task.id })

    await db.transaction(async (trx) =>
      conversations.deleteConversationsInTransaction(user.id, [chat.id], trx)
    )

    // The conversation delete cascade-deleted the task row, and both
    // memberships went with it in the same transaction.
    assert.isNull(await Task.find(task.id))
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)

    // Same for the temporary-purge path.
    const temporary = await conversations.createTemporaryConversation(actorFor(user), {
      title: 'Cascade temp',
    })
    const tempTask = await makeTask(user, temporary.id, 'Cascade temp task')
    await spaces.addItem(actorFor(user), space.id, {
      itemType: 'conversation',
      itemId: temporary.id,
    })
    await spaces.addItem(actorFor(user), space.id, { itemType: 'task', itemId: tempTask.id })

    await conversations.purgeTemporaryConversation(user.id, temporary.id)

    assert.isNull(await Task.find(tempTask.id))
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)
  })

  test('OVR-24: grouping a pending_upload vault file refuses typed, persists nothing, descriptor available:false', async ({
    assert,
  }) => {
    const spaces = await app.container.make(SpaceService)
    const user = await makeUser('spaces-pending@test.local')
    const file = await makeVaultFile(user, 'pending.pdf', { status: 'pending_upload' })
    const space = await spaces.create(actorFor(user), { name: 'Pending space' })

    await assert.rejects(
      () =>
        spaces.addItem(actorFor(user), space.id, {
          itemType: 'vault_file',
          itemId: file.id,
        }),
      InvalidSpaceRequestException
    )
    assert.lengthOf(await SpaceItem.query().where('space_id', space.id), 0)

    // A pre-existing membership row for the still-uploading file
    // describes as unavailable (never as a usable file).
    await SpaceItem.create({
      userId: user.id,
      spaceId: space.id,
      itemType: 'vault_file',
      itemId: file.id,
      addedAt: DateTime.now(),
    })
    const descriptors = await spaces.descriptorsForSpace(actorFor(user), space.id)
    assert.lengthOf(descriptors, 1)
    assert.isFalse(descriptors[0].available)
    assert.equal(descriptors[0].title, 'pending.pdf')
    assert.equal(descriptors[0].status, 'pending_upload')
  })
})
