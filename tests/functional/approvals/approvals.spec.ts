import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Approval from '#models/approval'
import Message from '#models/message'
import StandingApproval from '#models/standing_approval'
import DeviceService from '#services/account/device_service'
import ChatsService from '#services/chats/chats_service'
import ConversationService from '#services/conversations/conversation_service'
import ApprovalService from '#services/approvals/approval_service'
import ChatSidebarService from '#services/chats/chat_sidebar_service'
import RunRepository from '#repositories/conversations/run_repository'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Approvals Tester',
    email,
    password: 'secret-password',
  })
}

/**
 * A pending approval fixture through the real service (task + parked
 * step rows first, exactly like the run loop's park site).
 */
async function makePendingApproval(user: User, actionType = 'send_email'): Promise<Approval> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await db.transaction((trx) => conversations.getOrProvisionMain(user.id, trx))
  const runRepository = new RunRepository()
  const { task, step } = await db.transaction(async (trx) => {
    const createdTask = await runRepository.createTask(
      { userId: user.id, conversationId: conversation.id },
      trx
    )
    const createdStep = await runRepository.appendStep(
      {
        userId: user.id,
        taskId: createdTask.id,
        kind: 'tool',
        toolName: 'send_email',
        sensitive: true,
        input: { to: 'a@example.test', body: 'hello' },
        status: 'pending',
        idempotencyKey: `turn:${createdTask.id}:call-1`,
      },
      trx
    )
    await runRepository.insertStepKey(
      {
        userId: user.id,
        taskId: createdTask.id,
        taskStepId: createdStep.id,
        idempotencyKey: `turn:${createdTask.id}:call-1`,
      },
      trx
    )
    return { task: createdTask, step: createdStep }
  })
  const approvals = await app.container.make(ApprovalService)
  const result = await approvals.requestApproval(
    { userId: user.id, via: 'job' },
    {
      taskId: task.id,
      stepId: step.id,
      actionType,
      display: { to: 'a@example.test' },
      payload: { to: 'a@example.test', body: 'hello' },
    }
  )
  return Approval.findOrFail(result.approvalId)
}

test.group('Approvals web + settings (K040)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('deep link: GET /settings/approvals renders the dashboard with the approvals section and data', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-deep-link@test.local')

    const page = await client
      .get('/settings/approvals')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'approvals')
    assert.isArray(page.inertiaProps.settingsData.approvals.standingApprovals)
    assert.equal(page.inertiaProps.messages['settings.nav.approvals'], 'Approvals')
  })

  test('standing CRUD: create lists in settingsData, cancel revokes, foreign cancel leaves the row active', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-crud@test.local')
    const other = await createUser('approvals-crud-other@test.local')
    const session = await authSessionFor(user)

    const created = await client
      .post('/settings/approvals')
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .form({
        actionType: 'send_email',
        counterparty: 'boss@example.test',
        expiresInDays: 7,
      })
    created.assertStatus(302)

    const standing = await StandingApproval.query().where('user_id', user.id).first()
    assert.isDefined(standing)
    assert.equal(standing?.actionType, 'send_email')
    assert.equal(standing?.counterparty, 'boss@example.test')
    assert.isNull(standing?.revokedAt)

    const page = await client.get('/dashboard').withSession(session).withInertia()
    page.assertStatus(200)
    const listed = page.inertiaProps.settingsData.approvals.standingApprovals
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].id, standing?.id)

    // Another user cannot cancel it (existence-hiding error flash, row intact).
    const foreignCancel = await client
      .delete(`/settings/approvals/${standing?.id}`)
      .withSession(await authSessionFor(other))
      .redirects(0)
      .withCsrfToken()
    foreignCancel.assertStatus(302)
    const afterForeign = await StandingApproval.findOrFail(standing?.id as string)
    assert.isNull(afterForeign.revokedAt)

    const cancelled = await client
      .delete(`/settings/approvals/${standing?.id}`)
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
    cancelled.assertStatus(302)
    const afterCancel = await StandingApproval.findOrFail(standing?.id as string)
    assert.isNotNull(afterCancel.revokedAt)
  })

  test('standing validation: payment without a cap and expiry over 30 days are rejected', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-validation@test.local')
    const session = await authSessionFor(user)

    const payment = await client
      .post('/settings/approvals')
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .form({ actionType: 'payment', counterparty: 'vendor', currency: 'USD' })
    payment.assertStatus(302)
    assert.lengthOf(await StandingApproval.query().where('user_id', user.id), 0)

    // K040-R7: counterparty is required unconditionally.
    const noCounterparty = await client
      .post('/settings/approvals')
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .form({ actionType: 'send_email' })
    assert.include([302, 422], noCounterparty.status())
    assert.lengthOf(await StandingApproval.query().where('user_id', user.id), 0)

    const tooFar = await client
      .post('/settings/approvals')
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .form({ actionType: 'send_email', counterparty: 'a@example.test', expiresInDays: 31 })
    // Validation failure redirects back with errors (no row created).
    assert.include([302, 422], tooFar.status())
    assert.lengthOf(await StandingApproval.query().where('user_id', user.id), 0)

    const approvals = await app.container.make(ApprovalService)
    await assert.rejects(
      () =>
        approvals.createStandingApproval(
          { userId: user.id, via: 'dashboard' },
          { actionType: 'payment', counterparty: 'vendor' }
        ),
      'Standing approval is invalid.'
    )
  })

  test('web card endpoint: owner reads display fields without the hash; foreign ids 404', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-card@test.local')
    const other = await createUser('approvals-card-other@test.local')
    const approval = await makePendingApproval(user)

    const owned = await client
      .get(`/approvals/${approval.id}`)
      .withSession(await authSessionFor(user))
      .accept('json')
    owned.assertStatus(200)
    const body = owned.response.body as Record<string, unknown>
    assert.equal(body.status, 'pending')
    assert.equal(body.actionType, 'send_email')
    assert.equal(body.recipient, 'a@example.test')
    assert.property(body, 'payload')
    assert.notProperty(body, 'payloadHash')

    const foreign = await client
      .get(`/approvals/${approval.id}`)
      .withSession(await authSessionFor(other))
      .accept('json')
    foreign.assertStatus(404)
  })

  test('web decide: approve wins once, second decision is an already-decided no-op, edit needs a payload', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-decide@test.local')
    const session = await authSessionFor(user)
    const approval = await makePendingApproval(user)

    const editNoPayload = await client
      .post(`/approvals/${approval.id}/decide`)
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .json({ decision: 'edit' })
    // Validation failure: redirected back (or 422), approval untouched.
    assert.include([302, 422], editNoPayload.status())
    const afterEdit = await Approval.findOrFail(approval.id)
    assert.equal(afterEdit.status, 'pending')

    const decided = await client
      .post(`/approvals/${approval.id}/decide`)
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .json({ decision: 'approve' })
    decided.assertStatus(200)
    assert.equal((decided.response.body as Record<string, unknown>).outcome, 'decided')
    const afterApprove = await Approval.findOrFail(approval.id)
    assert.equal(afterApprove.status, 'approved')

    const second = await client
      .post(`/approvals/${approval.id}/decide`)
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
      .json({ decision: 'reject' })
    second.assertStatus(200)
    const secondBody = second.response.body as Record<string, unknown>
    assert.equal(secondBody.outcome, 'already_decided')
    assert.equal(secondBody.status, 'approved')
    const afterSecond = await Approval.findOrFail(approval.id)
    assert.equal(afterSecond.status, 'approved')
  })

  test('K110: the chat card shows what will be done, and its edit asks again for the new text (APR-13, APR-14)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-chat-card@test.local')
    const session = await authSessionFor(user)
    const approval = await makePendingApproval(user)
    const chats = await app.container.make(ChatsService)
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const page = await chats.getHistoryPage(user.id, main.id, null)

    // A tool nobody named yet is asked about by its own name.
    await makePendingApproval(await createUser('approvals-unnamed@test.local'), 'odd_tool')
    const unnamed = await Message.query().whereLike('content', '%odd_tool%').firstOrFail()
    assert.match(unnamed.content!, /^Approval needed: odd_tool\n/)

    assert.deepEqual(page.messages[0].card?.details, [
      { key: 'to', value: 'a@example.test', editable: true },
      { key: 'body', value: 'hello', editable: true },
    ])

    const decide = (body: Record<string, unknown>) =>
      client
        .post(`/approvals/${approval.id}/decide`)
        .withSession(session)
        .withInertia()
        .redirects(0)
        .withCsrfToken()
        .json(body)
    const edited = await decide({
      decision: 'edit',
      edits: { body: 'hi there', bcc: 'x@evil.test' },
    })
    edited.assertStatus(302)

    await approval.refresh()
    assert.equal(approval.status, 'edited')
    const successor = await Approval.query()
      .where('user_id', user.id)
      .where('status', 'pending')
      .firstOrFail()
    assert.deepEqual(successor.payload, { to: 'a@example.test', body: 'hi there' })

    // The old card may still be on another screen: it says so and changes nothing.
    const late = await decide({ decision: 'approve' })
    late.assertStatus(302)
    late.assertFlashMessage('error', 'This approval is no longer waiting for an answer.')
    await successor.refresh()
    assert.equal(successor.status, 'pending')
  })

  test('ACC-36: the chat panel counts what waits for the user, not what was decided', async ({
    assert,
  }) => {
    const user = await createUser('approvals-sidebar@test.local')
    const sidebar = await app.container.make(ChatSidebarService)

    const approval = await makePendingApproval(user)
    const waiting = await sidebar.forUser(user.id)
    assert.equal(waiting.pendingApprovalsCount, 1)

    await approval.merge({ status: 'rejected' }).save()
    const decided = await sidebar.forUser(user.id)
    assert.equal(decided.pendingApprovalsCount, 0)
  })

  test('Q2: POST /approvals/:id/withdraw withdraws (owner) and 404s for foreign users', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-withdraw@test.local')
    const other = await createUser('approvals-withdraw-other@test.local')
    const approval = await makePendingApproval(user)

    const foreign = await client
      .post(`/approvals/${approval.id}/withdraw`)
      .withSession(await authSessionFor(other))
      .redirects(0)
      .withCsrfToken()
      .json({})
    foreign.assertStatus(404)

    const owned = await client
      .post(`/approvals/${approval.id}/withdraw`)
      .withSession(await authSessionFor(user))
      .redirects(0)
      .withCsrfToken()
      .json({})
    owned.assertStatus(200)
    assert.equal((owned.response.body as Record<string, unknown>).status, 'withdrawn')
    const withdrawn = await Approval.findOrFail(approval.id)
    assert.equal(withdrawn.status, 'withdrawn')
  })

  test('K136: the chat card follows the action itself, and withdraws only before it starts (APR-19)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('approvals-outcome@test.local')
    const session = await authSessionFor(user)
    const approval = await makePendingApproval(user)
    const service = await app.container.make(ApprovalService)
    const chats = await app.container.make(ChatsService)
    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const card = async () => {
      const { messages } = await chats.getHistoryPage(user.id, main.id, null)
      return messages[0].card?.approval
    }

    await service.decide({ userId: user.id, via: 'dashboard' }, approval.id, 'approve', {
      via: 'dashboard',
    })
    assert.include(await card(), { outcome: 'working', canWithdraw: true })

    await conversations.updateStep(user.id, approval.taskStepId, { status: 'failed' })
    assert.include(await card(), { outcome: 'failed', canWithdraw: false })

    await conversations.updateStep(user.id, approval.taskStepId, { status: 'succeeded' })
    const late = await client
      .post(`/approvals/${approval.id}/withdraw`)
      .withSession(session)
      .withInertia()
      .redirects(0)
      .withCsrfToken()
    late.assertStatus(302)
    // It was done before the withdrawal, so the card never says that it was not.
    assert.include(await card(), { outcome: 'done', canWithdraw: false })
  })
})
