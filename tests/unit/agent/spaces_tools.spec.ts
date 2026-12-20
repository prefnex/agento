import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import Conversation from '#models/conversation'
import Task from '#models/task'
import Space from '#models/space'
import SpaceItem from '#models/space_item'
import {
  AddItemToSpaceTool,
  CreateSpaceTool,
  resolveSpaceToolDepsFromContainer,
} from '#agent/tools/spaces_tools'
import type { AssistantToolContext } from '#contracts/assistant_tool'
import ResourceLimits from '#contracts/extensions/resource_limits'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Spaces Tools Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
}

function ctxFor(user: User, conversationId: string): AssistantToolContext {
  return {
    userId: user.id,
    conversationId,
    taskId: '00000000-0000-7000-8000-000000000000',
    signal: new AbortController().signal,
  }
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

type RunResult = Record<string, unknown>

async function runTool(
  tool: CreateSpaceTool | AddItemToSpaceTool,
  ctx: AssistantToolContext,
  rawArgs: Record<string, unknown>
): Promise<RunResult> {
  // The runner validates with VineJS before executing (ARC-42);
  // mirror that here so the tool sees cleaned args.
  const args = (await tool.parametersValidator.validate(rawArgs)) as Record<string, unknown>
  return (await tool.execute(ctx, args)) as RunResult
}

test.group('Space tools (K070)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/SPC-01: create_space from chat executes directly, persists owned by the user, and is non-sensitive', async ({
    assert,
  }) => {
    const user = await makeUser('spaces-tools-ac1@test.local')
    const chat = await makeConversation(user, 'chat')
    const tool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    assert.isFalse(tool.sensitive)
    assert.equal(tool.execution, 'inline')

    const result = await runTool(tool, ctxFor(user, chat.id), {
      name: 'رحلة دهب',
      description: 'كل ما يخص شراء الدهب',
    })

    assert.equal(result.outcome, 'created')
    assert.equal(result.name, 'رحلة دهب')
    const space = await Space.find(String(result.spaceId))
    assert.exists(space)
    assert.equal(space!.userId, user.id)
    assert.equal(space!.description, 'كل ما يخص شراء الدهب')
  })

  test('AC6/SPC-06: create_space beyond the plan cap refuses with the typed cap outcome', async ({
    assert,
    cleanup,
  }) => {
    const user = await makeUser('spaces-tools-cap@test.local')
    const chat = await makeConversation(user, 'chat')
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

    const tool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    const first = await runTool(tool, ctxFor(user, chat.id), { name: 'First' })
    assert.equal(first.outcome, 'created')

    const second = await runTool(tool, ctxFor(user, chat.id), { name: 'Second' })
    assert.equal(second.outcome, 'over_cap')
    assert.equal(second.limit, 1)
    assert.equal(second.actual, 1)
    assert.equal(
      await Space.query()
        .where('user_id', user.id)
        .count('* as t')
        .then((r) => Number(r[0].$extras.t)),
      1
    )
  })

  test('AC2/SPC-02: add_item_to_space resolves by exact name and groups the item idempotently', async ({
    assert,
  }) => {
    const user = await makeUser('spaces-tools-ac2@test.local')
    const chat = await makeConversation(user, 'سعر الدهب النهارده')
    const task = await makeTask(user, chat.id, 'شراء الدهب')
    const createTool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    const created = await runTool(createTool, ctxFor(user, chat.id), { name: 'رحلة دهب' })
    const spaceId = String(created.spaceId)

    const addTool = new AddItemToSpaceTool(resolveSpaceToolDepsFromContainer)
    assert.isFalse(addTool.sensitive)
    const added = await runTool(addTool, ctxFor(user, chat.id), {
      spaceName: 'رحلة دهب',
      itemType: 'task',
      itemId: task.id,
    })
    assert.equal(added.outcome, 'added')
    assert.equal(added.spaceId, spaceId)
    assert.exists(
      await SpaceItem.query()
        .where({ space_id: spaceId, item_type: 'task', item_id: task.id })
        .first()
    )

    const again = await runTool(addTool, ctxFor(user, chat.id), {
      spaceName: 'رحلة دهب',
      itemType: 'task',
      itemId: task.id,
    })
    assert.equal(again.outcome, 'already_added')
    assert.equal(
      await SpaceItem.query()
        .where('space_id', spaceId)
        .count('* as t')
        .then((r) => Number(r[0].$extras.t)),
      1
    )
  })

  test('AC2: unknown space name refuses typed and persists nothing', async ({ assert }) => {
    const user = await makeUser('spaces-tools-unknown@test.local')
    const chat = await makeConversation(user, 'chat')
    const item = await makeConversation(user, 'to group')

    const addTool = new AddItemToSpaceTool(resolveSpaceToolDepsFromContainer)
    const result = await runTool(addTool, ctxFor(user, chat.id), {
      spaceName: 'لا توجد',
      itemType: 'conversation',
      itemId: item.id,
    })

    assert.equal(result.outcome, 'space_not_found')
    assert.equal(result.spaceName, 'لا توجد')
    assert.lengthOf(await SpaceItem.query().where('user_id', user.id), 0)
  })

  test('AC2: ambiguous space name refuses typed and persists nothing', async ({ assert }) => {
    const user = await makeUser('spaces-tools-ambiguous@test.local')
    const chat = await makeConversation(user, 'chat')
    const item = await makeConversation(user, 'to group')
    const createTool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    await runTool(createTool, ctxFor(user, chat.id), { name: 'رحلة' })
    await runTool(createTool, ctxFor(user, chat.id), { name: 'رحلة' })

    const addTool = new AddItemToSpaceTool(resolveSpaceToolDepsFromContainer)
    const result = await runTool(addTool, ctxFor(user, chat.id), {
      spaceName: 'رحلة',
      itemType: 'conversation',
      itemId: item.id,
    })

    assert.equal(result.outcome, 'ambiguous_space_name')
    assert.equal(result.matches, 2)
    assert.lengthOf(await SpaceItem.query().where('user_id', user.id), 0)
  })

  test("AC2/OVR-24: another user's item refuses typed and persists nothing", async ({ assert }) => {
    const owner = await makeUser('spaces-tools-owner@test.local')
    const outsider = await makeUser('spaces-tools-outsider@test.local')
    const ownerChat = await makeConversation(owner, 'owner chat')
    const outsiderChat = await makeConversation(outsider, 'outsider chat')
    const outsiderTask = await makeTask(outsider, outsiderChat.id, 'not yours')
    const createTool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    await runTool(createTool, ctxFor(owner, ownerChat.id), { name: 'رحلة دهب' })

    const addTool = new AddItemToSpaceTool(resolveSpaceToolDepsFromContainer)
    const result = await runTool(addTool, ctxFor(owner, ownerChat.id), {
      spaceName: 'رحلة دهب',
      itemType: 'task',
      itemId: outsiderTask.id,
    })

    assert.equal(result.outcome, 'item_not_found')
    assert.lengthOf(await SpaceItem.query().where('user_id', owner.id), 0)
  })

  test('tool validators clean names and refuse unknown item kinds', async ({ assert }) => {
    const createTool = new CreateSpaceTool(resolveSpaceToolDepsFromContainer)
    const cleaned = await createTool.parametersValidator.validate({ name: '  رحلة دهب  ' })
    assert.equal(cleaned.name, 'رحلة دهب')

    const addTool = new AddItemToSpaceTool(resolveSpaceToolDepsFromContainer)
    await assert.rejects(() =>
      addTool.parametersValidator.validate({
        spaceName: 'رحلة دهب',
        itemType: 'secret_file',
        itemId: '00000000-0000-7000-8000-000000000000',
      })
    )
  })
})
