import { createHash } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import type { SessionData } from '@adonisjs/session/types'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import ChannelLinkCode from '#models/channel_link_code'
import Conversation from '#models/conversation'
import Message from '#models/message'
import ActivityLog from '#models/activity_log'
import OutboxEntry from '#models/outbox_entry'
import DeviceService from '#services/account/device_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import MailSettingsService from '#services/settings/mail_settings_service'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const WEBHOOK_SECRET = 'test-webhook-secret'
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'
const PASSWORD = 'secret-password'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Linking User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

async function authSessionFor(user: User): Promise<SessionData> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

/**
 * Holds the after-commit enqueue so outbox rows stay pending and
 * assertable (same pattern as the K034 webhook spec).
 */
async function holdOutboxRowsPending(): Promise<() => void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  return () => {
    queue.enqueue = originalEnqueue
  }
}

function textUpdate(externalUserId: number, messageId: number, text: string) {
  return {
    update_id: 910000000 + messageId,
    message: {
      message_id: messageId,
      from: { id: externalUserId, is_bot: false, first_name: 'Omar', last_name: 'Test' },
      chat: { id: externalUserId, type: 'private' },
      date: 1797638000,
      text,
    },
  }
}

type WebhookResponse = {
  assertStatus(status: number): void
}

type WebhookClient = {
  post(url: string): {
    header(
      key: string,
      value: string
    ): {
      json(body: unknown): { redirects(count: number): Promise<WebhookResponse> }
    }
  }
}

async function postWebhook(client: WebhookClient, update: unknown) {
  return client
    .post('/telegram/webhook')
    .header(SECRET_HEADER, WEBHOOK_SECRET)
    .json(update)
    .redirects(0)
}

test.group('Telegram account linking (K035)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    try {
      const queue = await app.container.make('queue')
      await queue.getQueue('outbound').obliterate({ force: true })
      await queue.getQueue('interactive').obliterate({ force: true })
    } catch {
      // Redis unreachable: nothing was enqueued either.
    }
  })

  test('AC1: dashboard code + /start links the identity, stamps used_at, logs and queues confirmation', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    const mailSettings = await app.container.make(MailSettingsService)
    const restoreMailEnv = mailSettings.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-ac1@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })

      const response = await postWebhook(client, textUpdate(710001, 1101, `/start ${code}`))
      response.assertStatus(200)

      const identity = await ChannelIdentity.findByOrFail('externalId', '710001')
      assert.equal(identity.userId, user.id)
      assert.equal(identity.channel, 'telegram')
      assert.equal(identity.displayName, 'Omar Test')
      assert.equal(identity.notificationsEnabled, true)
      assert.equal(identity.approvalsEnabled, true)
      assert.isNotNull(identity.linkedAt)

      const codeRow = await ChannelLinkCode.query().where('user_id', user.id).firstOrFail()
      assert.isNotNull(codeRow.usedAt)

      // The /start message itself records normally under the new identity.
      const conversation = await Conversation.findByOrFail('channelIdentityId', identity.id)
      assert.equal(conversation.kind, 'channel')
      assert.equal(conversation.userId, user.id)
      // K038: redeem provisioned exactly one channel conversation through
      // ConversationService (delegated via ChannelMessageService).
      assert.lengthOf(await Conversation.query().where('channel_identity_id', identity.id), 1)
      const message = await Message.findByOrFail('externalMessageId', '1101')
      assert.equal(message.userId, user.id)
      assert.equal(message.conversationId, conversation.id)
      // K035-R2: the code is a credential and is redacted before storing.
      assert.equal(message.content, '/start •••')
      assert.notInclude(message.content ?? '', code)

      // Confirmation outbound queued in the redeem transaction.
      const outbound = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.outbound')
      assert.equal(outbound.userId, user.id)
      assert.equal(outbound.queue, 'outbound')
      assert.equal(outbound.payloadVersion, 1)
      assert.equal(outbound.payload.channel, 'telegram')
      assert.equal(outbound.payload.externalChatId, '710001')
      assert.equal(outbound.payload.kind, 'link_result')
      assert.include(outbound.payload.text, 'linked')

      const logs = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'account.channel_linked')
      assert.lengthOf(logs, 1)
      assert.deepEqual(logs[0].params, { channel: 'telegram' })
      assert.equal(logs[0].decisionSource, 'user')
      assert.equal(logs[0].result, 'success')

      // K035-Q3 (P003 ACC-03): the link notification email is queued
      // in-transaction on the mail outbox, with no secrets in the payload.
      const mailRow = await OutboxEntry.findByOrFail('jobName', 'mail.send')
      assert.equal(mailRow.userId, user.id)
      assert.equal(mailRow.payload.messageKey, 'channel_linked_notice')
      assert.equal(mailRow.payload.params.channel, 'telegram')
      assert.isString(mailRow.payload.params.occurredAtIso)
      assert.notInclude(JSON.stringify(mailRow.payload), code)

      // The inbound outbox payload carries the redacted text too (R2).
      const inboundRow = await OutboxEntry.findByOrFail('jobName', 'channel.telegram.inbound')
      assert.equal(inboundRow.payload.text, '/start •••')
    } finally {
      releaseOutboxHold()
      restoreMailEnv()
      mailSettings.clearCache()
    }
  })

  test('Q2: the group form /start@BotName <code> also links', async ({ assert, client }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-group-form@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })

      const response = await postWebhook(
        client,
        textUpdate(710011, 1901, `/start@AgentoBot ${code}`)
      )
      response.assertStatus(200)

      const identity = await ChannelIdentity.findByOrFail('externalId', '710011')
      assert.equal(identity.userId, user.id)
      const message = await Message.findByOrFail('externalMessageId', '1901')
      assert.equal(message.content, '/start@AgentoBot •••')
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC1: POST link-code endpoint creates a hashed code row; settings props expose a flashed link code', async ({
    assert,
    client,
  }) => {
    const user = await makeUser('link-endpoint@test.local')
    const session = await authSessionFor(user)

    const response = await client
      .post('/settings/channels/telegram/link-code')
      .withSession(session)
      .header('referer', '/settings/account')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/settings/account')

    const codeRow = await ChannelLinkCode.query().where('user_id', user.id).firstOrFail()
    assert.isNull(codeRow.usedAt)
    assert.lengthOf(Buffer.from(codeRow.codeHash), 32)

    // K035-R4: the POST response itself carries the flashed plaintext
    // code (the write leg of the flash), and its hash must match the row.
    const flashed: unknown = response.flashMessage('telegramLinkCode')
    let flashedHash: string | null = null
    if (
      flashed !== null &&
      typeof flashed === 'object' &&
      'code' in flashed &&
      typeof flashed.code === 'string' &&
      'expiresAt' in flashed &&
      typeof flashed.expiresAt === 'string'
    ) {
      flashedHash = createHash('sha256').update(flashed.code).digest('hex')
    }
    assert.isNotNull(flashedHash)
    assert.equal(flashedHash, Buffer.from(codeRow.codeHash).toString('hex'))

    // The controller flashes the plaintext code (hash-only storage) and
    // the next settings render exposes it from the flash — the same
    // transport the 2FA setup/recovery codes use. The test client cannot
    // replay the POST response's session cookie, so the flash payload is
    // seeded into the session directly here.
    const expiresAt = DateTime.now().plus({ minutes: 10 }).toISO()
    const page = await client
      .get('/settings/channels')
      .withSession({
        ...session,
        __flash__: { telegramLinkCode: { code: 'probe-link-code', expiresAt } },
      })
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaPropsContains({ settingsSection: 'channels' })
    const linkCode = page.inertiaProps.settingsData.channels.telegramLinkCode
    assert.isNotNull(linkCode)
    assert.equal(linkCode.code, 'probe-link-code')
    assert.equal(linkCode.expiresAt, expiresAt)
    assert.isNull(page.inertiaProps.settingsData.channels.telegramIdentity)
    // K060: the Telegram block moved out of the account section.
    assert.isUndefined(
      (page.inertiaProps.settingsData.account as Record<string, unknown>).telegramIdentity
    )
  })

  test('AC2: replaying the same /start update links once and queues nothing twice', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-ac2-replay@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
      const update = textUpdate(710002, 1201, `/start ${code}`)

      const first = await postWebhook(client, update)
      first.assertStatus(200)
      const replay = await postWebhook(client, update)
      replay.assertStatus(200)

      assert.lengthOf(await ChannelIdentity.query(), 1)
      assert.lengthOf(await Message.query(), 1)
      const outbound = await OutboxEntry.query().where('job_name', 'channel.telegram.outbound')
      assert.lengthOf(outbound, 1)
      const logs = await ActivityLog.query().where('action', 'account.channel_linked')
      assert.lengthOf(logs, 1)
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC2: an expired code from an unlinked sender writes no identity/message and queues only the failure reply', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-ac2-expired@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
      await ChannelLinkCode.query()
        .where('user_id', user.id)
        .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() })

      const response = await postWebhook(client, textUpdate(710003, 1301, `/start ${code}`))
      response.assertStatus(200)

      assert.lengthOf(await ChannelIdentity.query(), 0)
      assert.lengthOf(await Message.query(), 0)
      assert.lengthOf(await Conversation.query(), 0)
      assert.lengthOf(await ActivityLog.query(), 0)

      const outbound = await OutboxEntry.query()
      assert.lengthOf(outbound, 1)
      assert.equal(outbound[0].jobName, 'channel.telegram.outbound')
      assert.isNull(outbound[0].userId)
      assert.equal(outbound[0].payload.kind, 'link_result')
      assert.include(outbound[0].payload.text, 'invalid or has expired')
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC2: an unknown code from an unlinked sender drops the message and queues the failure reply', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const response = await postWebhook(client, textUpdate(710004, 1401, '/start nope-nope'))
      response.assertStatus(200)

      assert.lengthOf(await ChannelIdentity.query(), 0)
      assert.lengthOf(await Message.query(), 0)
      assert.lengthOf(await Conversation.query(), 0)

      const outbound = await OutboxEntry.query()
      assert.lengthOf(outbound, 1)
      assert.equal(outbound[0].jobName, 'channel.telegram.outbound')
      assert.include(outbound[0].payload.text, 'invalid or has expired')
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC4: a code for account A cannot claim an identity already linked to account B', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const owner = await makeUser('link-ac4-owner@test.local')
      const claimant = await makeUser('link-ac4-claimant@test.local')
      const identity = await ChannelIdentity.create({
        userId: owner.id,
        channel: 'telegram',
        externalId: '710005',
        displayName: 'Owner',
        notificationsEnabled: true,
        approvalsEnabled: true,
        linkedAt: DateTime.now(),
      })
      const { code } = await service.createLinkCode({ userId: claimant.id, via: 'dashboard' })

      // The identity exists, so ingest takes the already-linked path: the
      // message records under the owner and the claimant gains nothing.
      const response = await postWebhook(client, textUpdate(710005, 1501, `/start ${code}`))
      response.assertStatus(200)

      const reloaded = await ChannelIdentity.findOrFail(identity.id)
      assert.equal(reloaded.userId, owner.id)
      assert.lengthOf(await ChannelIdentity.query(), 1)

      const claimantCode = await ChannelLinkCode.query().where('user_id', claimant.id).firstOrFail()
      assert.isNull(claimantCode.usedAt)
      assert.lengthOf(await ActivityLog.query().where('user_id', claimant.id), 0)

      const message = await Message.findByOrFail('externalMessageId', '1501')
      assert.equal(message.userId, owner.id)
      // K035-R2: the still-valid claimant code is redacted on this path too.
      assert.equal(message.content, '/start •••')
      assert.notInclude(message.content ?? '', code)

      const outbound = await OutboxEntry.query().where('job_name', 'channel.telegram.outbound')
      assert.lengthOf(outbound, 1)
      assert.equal(outbound[0].userId, owner.id)
      assert.include(outbound[0].payload.text, 'already linked')
    } finally {
      releaseOutboxHold()
    }
  })

  test('already-linked sender sending /start records the message and queues the already-linked reply', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const user = await makeUser('link-already@test.local')
      await ChannelIdentity.create({
        userId: user.id,
        channel: 'telegram',
        externalId: '710006',
        displayName: 'Omar',
        notificationsEnabled: true,
        approvalsEnabled: true,
        linkedAt: DateTime.now(),
      })

      const response = await postWebhook(client, textUpdate(710006, 1601, '/start'))
      response.assertStatus(200)

      const message = await Message.findByOrFail('externalMessageId', '1601')
      assert.equal(message.userId, user.id)
      assert.equal(message.content, '/start')

      const outbound = await OutboxEntry.query().where('job_name', 'channel.telegram.outbound')
      assert.lengthOf(outbound, 1)
      assert.include(outbound[0].payload.text, 'already linked')
    } finally {
      releaseOutboxHold()
    }
  })

  test('AC3: unlinking deletes the identity, keeps the conversation, and later messages drop again', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-ac3@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
      const linked = await postWebhook(client, textUpdate(710007, 1701, `/start ${code}`))
      linked.assertStatus(200)

      const identity = await ChannelIdentity.findByOrFail('externalId', '710007')
      const conversation = await Conversation.findByOrFail('channelIdentityId', identity.id)

      const session = await authSessionFor(user)
      const response = await client
        .delete(`/settings/channels/telegram/${identity.id}`)
        .withSession(session)
        .header('referer', '/settings/account')
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)

      assert.equal(await ChannelIdentity.query().where('id', identity.id).first(), null)

      // The conversation survives with its identity FK nulled (SET NULL).
      const surviving = await Conversation.findOrFail(conversation.id)
      assert.isNull(surviving.channelIdentityId)
      assert.equal(surviving.userId, user.id)

      const logs = await ActivityLog.query()
        .where('user_id', user.id)
        .where('action', 'account.channel_unlinked')
      assert.lengthOf(logs, 1)
      assert.deepEqual(logs[0].params, { channel: 'telegram' })

      // Later bot messages from that account drop again: 200, zero new rows.
      const messagesBefore = await Message.query()
      const outboxBefore = await OutboxEntry.query()
      const dropped = await postWebhook(client, textUpdate(710007, 1702, 'hello again'))
      dropped.assertStatus(200)
      assert.lengthOf(await Message.query(), messagesBefore.length)
      assert.lengthOf(await OutboxEntry.query(), outboxBefore.length)
      assert.lengthOf(await ChannelIdentity.query(), 0)
    } finally {
      releaseOutboxHold()
    }
  })

  test('endpoints: unauthenticated requests redirect to login and a foreign unlink is 404', async ({
    assert,
    client,
  }) => {
    const owner = await makeUser('link-foreign-owner@test.local')
    const stranger = await makeUser('link-foreign-stranger@test.local')
    const identity = await ChannelIdentity.create({
      userId: owner.id,
      channel: 'telegram',
      externalId: '710008',
      displayName: 'Owner',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })

    const anonymousPost = await client
      .post('/settings/channels/telegram/link-code')
      .withCsrfToken()
      .redirects(0)
    anonymousPost.assertStatus(302)
    anonymousPost.assertHeader('location', '/login')

    const anonymousDelete = await client
      .delete(`/settings/channels/telegram/${identity.id}`)
      .withCsrfToken()
      .redirects(0)
    anonymousDelete.assertStatus(302)
    anonymousDelete.assertHeader('location', '/login')

    const foreign = await client
      .delete(`/settings/channels/telegram/${identity.id}`)
      .withSession(await authSessionFor(stranger))
      .header('referer', '/settings/account')
      .withCsrfToken()
      .redirects(0)
    foreign.assertStatus(404)

    // Nothing changed for the owner.
    assert.isNotNull(await ChannelIdentity.find(identity.id))
    assert.lengthOf(await ChannelLinkCode.query(), 0)
    assert.lengthOf(await ActivityLog.query(), 0)
  })

  test('settings props expose the linked identity after linking', async ({ assert, client }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-props@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
      const link = await service.redeemLinkCode(code, {
        channel: 'telegram',
        externalId: '710009',
        externalChatId: '710009',
        displayName: 'Omar Test',
      })
      assert.equal(link.outcome, 'linked')

      const page = await client
        .get('/settings/channels')
        .withSession(await authSessionFor(user))
        .withInertia()
      page.assertStatus(200)

      const telegramIdentity = page.inertiaProps.settingsData.channels.telegramIdentity
      assert.isNotNull(telegramIdentity)
      assert.equal(telegramIdentity.displayName, 'Omar Test')
      assert.isString(telegramIdentity.linkedAt)
      assert.isNull(page.inertiaProps.settingsData.channels.telegramLinkCode)
      assert.lengthOf(page.inertiaProps.settingsData.channels.linkedIdentities, 1)
    } finally {
      releaseOutboxHold()
    }
  })

  test('an unlinked non-/start message returns 200 and writes zero rows with no outbound', async ({
    assert,
    client,
  }) => {
    const response = await postWebhook(client, textUpdate(710010, 1801, 'hello assistant'))
    response.assertStatus(200)

    assert.lengthOf(await Message.query(), 0)
    assert.lengthOf(await Conversation.query(), 0)
    assert.lengthOf(await ChannelIdentity.query(), 0)
    assert.lengthOf(await OutboxEntry.query(), 0)
  })
})
