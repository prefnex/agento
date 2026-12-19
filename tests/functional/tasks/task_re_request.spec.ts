import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Approval from '#models/approval'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Re-request Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
    timezone: 'UTC',
  })
}

test.group('Task approval re-request (K053/TSK-11)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('dashboard re-request creates a fresh approval and reopens the step', async ({
    assert,
    client,
  }) => {
    const user = await createUser('rerequest@test.local')
    const other = await createUser('rerequest-other@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)

    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Send the report',
      status: 'failed',
      pausedReason: null,
      plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
      unitsSpent: '0',
      startedAt: DateTime.now().minus({ hours: 2 }),
      finishedAt: DateTime.now().minus({ hours: 1 }),
    })
    const step = await TaskStep.create({
      userId: user.id,
      taskId: task.id,
      seq: 1,
      kind: 'tool',
      toolName: 'send_tool',
      sensitive: true,
      connectionId: null,
      input: { text: 'hello' },
      output: { approval: 'expired', cancelled: true },
      status: 'skipped',
      idempotencyKey: null,
      attempt: 1,
      error: null,
      dependsOn: [],
    })
    const expired = await Approval.create({
      userId: user.id,
      taskId: task.id,
      taskStepId: step.id,
      standingApprovalId: null,
      actionType: 'send_tool',
      payload: { text: 'hello' },
      payloadHash: Buffer.from('deadbeef'),
      targetAccount: null,
      recipient: null,
      amountMinor: null,
      currency: null,
      reversible: false,
      status: 'expired',
      decidedVia: null,
      decidedChannelIdentityId: null,
      decidedAt: DateTime.now().minus({ hours: 1 }),
      expiresAt: DateTime.now().minus({ hours: 1 }),
    })

    // Foreign task ids stay hidden (existence hiding).
    const foreign = await client
      .post(`/tasks/${task.id}/request-approval`)
      .withSession(await authSessionFor(other))
      .form({ stepId: step.id })
      .withCsrfToken()
      .redirects(0)
    foreign.assertStatus(404)

    const response = await client
      .post(`/tasks/${task.id}/request-approval`)
      .withSession(await authSessionFor(user))
      .form({ stepId: step.id })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const fresh = await Approval.query()
      .where('taskStepId', step.id)
      .where('status', 'pending')
      .first()
    assert.isNotNull(fresh)
    assert.notEqual(fresh!.id, expired.id)
    assert.isTrue(fresh!.expiresAt.toMillis() > DateTime.now().toMillis())

    const reopened = await TaskStep.findOrFail(step.id)
    assert.equal(reopened.status, 'pending')
    const reopenedTask = await Task.findOrFail(task.id)
    assert.equal(reopenedTask.status, 'waiting_approval')
    assert.isNull(reopenedTask.finishedAt)
  })
})
