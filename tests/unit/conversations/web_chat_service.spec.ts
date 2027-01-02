import { test } from '@japa/runner'
import { existsSync } from 'node:fs'
import { mkdtemp, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import InstanceSetting from '#models/instance_setting'
import Message from '#models/message'
import OutboxEntry from '#models/outbox_entry'
import VaultFile from '#models/vault_file'
import ConversationService from '#services/conversations/conversation_service'
import WebChatService from '#services/conversations/web_chat_service'
import FileUnderstandingService, {
  chatAttachmentTempPath,
} from '#services/vault/file_understanding_service'
import { chatAttachmentExtractJob } from '#jobs/vault/file_understanding_job'
import { webChatTextValidator } from '#validators/conversations/web_chat'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'

const PASSWORD = 'secret-password'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Web Chat Tester',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

interface EnqueueCall {
  jobName: string
  payload: Record<string, unknown>
  options: Record<string, unknown>
}

/**
 * Records real queue enqueues (the outbox row deletes itself after a
 * successful enqueue, so the dispatch is asserted at the queue seam —
 * the assistant_run.spec.ts pattern).
 */
async function recordEnqueues(): Promise<{ calls: EnqueueCall[]; restore: () => void }> {
  const calls: EnqueueCall[] = []
  const queue = await app.container.make('queue')
  const original = queue.enqueue.bind(queue)
  queue.enqueue = (async (jobName: string, payload: unknown, options?: Record<string, unknown>) => {
    calls.push({ jobName, payload: payload as Record<string, unknown>, options: options ?? {} })
    return { id: 'recorded-job' } as never
  }) as typeof queue.enqueue
  return {
    calls,
    restore: () => {
      queue.enqueue = original
    },
  }
}

async function waitForEnqueue(calls: EnqueueCall[], least = 1): Promise<void> {
  for (let attempt = 0; attempt < 200 && calls.length < least; attempt++) {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 5)
    await promise
  }
}

async function makeIdentity(user: User, externalId: string): Promise<ChannelIdentity> {
  return ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId,
    displayName: 'Web Chat TG',
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
}

test.group('WebChatService (K089)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('main conversation: text is stored and the turn is enqueued with the burst debounce', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-main@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendText(actorFor(user), main.id, 'ذكرني بعد 5 دقايق')
      await waitForEnqueue(recorder.calls)

      assert.equal(message.role, 'user')
      assert.equal(message.inputType, 'text')
      assert.isNull(message.channel)
      assert.equal(message.content, 'ذكرني بعد 5 دقايق')

      assert.lengthOf(recorder.calls, 1)
      assert.equal(recorder.calls[0].jobName, 'assistant.turn')
      assert.equal(recorder.calls[0].payload.userId, user.id)
      assert.equal(recorder.calls[0].payload.conversationId, main.id)
      assert.equal(recorder.calls[0].payload.triggerMessageId, message.id)
      assert.equal(recorder.calls[0].options.delay, 250)
    } finally {
      recorder.restore()
    }
  })

  test('side conversation: text is stored and enqueued the same way', async ({ assert }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-side@test.local')
    const side = await conversations.createSideConversation(actorFor(user), { title: 'Trip' })
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendText(actorFor(user), side.id, 'ابعته')
      await waitForEnqueue(recorder.calls)

      assert.equal(message.conversationId, side.id)
      assert.lengthOf(recorder.calls, 1)
      assert.equal(recorder.calls[0].jobName, 'assistant.turn')
      assert.lengthOf(await Message.query().where('conversation_id', side.id), 1)
    } finally {
      recorder.restore()
    }
  })

  test('channel and temporary conversations refuse web text as not-found, storing nothing', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-refused@test.local')
    const actor = actorFor(user)

    const identity = await makeIdentity(user, 'webchat-refused-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const temporary = await conversations.createTemporaryConversation(actor)

    await assert.rejects(
      () => service.sendText(actor, channel.id, 'hi'),
      ConversationNotFoundException
    )
    await assert.rejects(
      () => service.sendText(actor, temporary.id, 'hi'),
      ConversationNotFoundException
    )
    assert.lengthOf(await Message.query().where('user_id', user.id), 0)
    assert.lengthOf(await OutboxEntry.query().where('user_id', user.id), 0)
  })

  test("another user's conversation is refused as not-found", async ({ assert }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const owner = await makeUser('webchat-owner@test.local')
    const stranger = await makeUser('webchat-stranger@test.local')
    const main = await conversations.getOrProvisionMain(owner.id)

    await assert.rejects(
      () => service.sendText(actorFor(stranger), main.id, 'hi'),
      ConversationNotFoundException
    )
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
    assert.lengthOf(await OutboxEntry.query().where('user_id', stranger.id), 0)
  })

  test('validator: empty, whitespace-only and over-4096 texts are rejected; valid text is trimmed', async ({
    assert,
  }) => {
    await assert.rejects(() => webChatTextValidator.validate({ text: '' }))
    await assert.rejects(() => webChatTextValidator.validate({ text: '   ' }))
    await assert.rejects(() => webChatTextValidator.validate({ text: 'x'.repeat(4097) }))
    const ok = await webChatTextValidator.validate({ text: '  hello  ' })
    assert.equal(ok.text, 'hello')
    const atLimit = await webChatTextValidator.validate({ text: 'x'.repeat(4096) })
    assert.lengthOf(atLimit.text, 4096)
  })
})

test.group('WebChatService.sendFile (K090)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  async function writeUpload(
    name: string,
    bytes: Buffer
  ): Promise<{ tmpPath: string; fileName: string; mimeType: string; size: number }> {
    const dir = await mkdtemp(join(tmpdir(), 'webchat-upload-'))
    const tmpPath = join(dir, name)
    await writeFile(tmpPath, bytes)
    return { tmpPath, fileName: name, mimeType: 'text/plain', size: bytes.length }
  }

  test('files of one message: only the last one starts the reply soon (ACC-51)', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-files@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const upload = await writeUpload('note.txt', Buffer.from('one of two', 'utf8'))
    const recorder = await recordEnqueues()
    try {
      await service.sendFile(actorFor(user), main.id, upload, { hasMore: true })
      await service.sendFile(actorFor(user), main.id, upload, { caption: 'الاتنين دول' })
      const turns = () => recorder.calls.filter(({ jobName }) => jobName === 'assistant.turn')
      await waitForEnqueue(recorder.calls, 4)
      assert.deepEqual(
        turns().map(({ options }) => options.delay),
        [60_000, 250]
      )
    } finally {
      recorder.restore()
    }
  })

  test('stores the file message, persists temp bytes, enqueues extract then the debounced turn', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const understanding = await app.container.make(FileUnderstandingService)
    const user = await makeUser('webchat-file-main@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const upload = await writeUpload('note.txt', Buffer.from('hello attachment', 'utf8'))
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendFile(actorFor(user), main.id, upload, {
        caption: '  اقرأ ده  ',
      })
      await waitForEnqueue(recorder.calls)

      assert.equal(message.inputType, 'file')
      assert.equal(message.content, 'اقرأ ده')
      const summary = (message.attachmentSummary ?? {}) as Record<string, unknown>
      assert.equal(summary.file_name, 'note.txt')
      assert.equal(summary.source, 'upload')

      assert.isTrue(existsSync(chatAttachmentTempPath(message.id)))

      assert.lengthOf(recorder.calls, 2)
      const [extract, turn] = recorder.calls
      assert.equal(extract.jobName, 'chat.attachment.extract')
      assert.equal(extract.payload.source, 'upload')
      assert.equal(extract.payload.messageId, message.id)
      assert.notProperty(extract.payload, 'fileId')
      assert.equal(turn.jobName, 'assistant.turn')
      assert.equal(turn.payload.triggerMessageId, message.id)
      assert.equal(turn.options.delay, 250)

      // The extraction leg reads the persisted bytes and stages them.
      const staged = await understanding.stageChatAttachment({
        userId: user.id,
        messageId: message.id,
        source: 'upload',
        fileName: 'note.txt',
        mimeType: 'text/plain',
        fileSize: upload.size,
      })
      assert.isTrue(staged)
      assert.isTrue(existsSync(chatAttachmentTempPath(message.id)))

      // K090-R4: turn-end cleanup must not delete upload bytes before
      // understanding reaches a terminal status.
      await understanding.cleanupChatAttachmentTemp([message.id], user.id)
      assert.isTrue(existsSync(chatAttachmentTempPath(message.id)))

      await understanding.cleanupChatAttachmentTemp([message.id])
      assert.isFalse(existsSync(chatAttachmentTempPath(message.id)))
      const vaultFiles = await VaultFile.query()
        .where('user_id', user.id)
        .count('* as total')
        .first()
      assert.equal(Number(vaultFiles?.$extras.total ?? 0), 0)
    } finally {
      recorder.restore()
    }
  })

  test('legacy telegram-shaped job payload still validates (backward compatibility)', async ({
    assert,
  }) => {
    const userId = '01a29a85-0000-7000-8000-000000000001'
    const messageId = '01a29a85-0000-7000-8000-000000000002'
    const legacy = await chatAttachmentExtractJob.payload.validate({
      userId,
      messageId,
      fileId: 'telegram-file-1',
    })
    assert.equal(legacy.fileId, 'telegram-file-1')
    const upload = await chatAttachmentExtractJob.payload.validate({
      userId,
      messageId,
      source: 'upload',
    })
    assert.equal(upload.source, 'upload')
    assert.isUndefined(upload.fileId)
  })

  test('a .jpg by name with text bytes is refused by content before storing anything', async ({
    assert,
  }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-file-fake@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const upload = await writeUpload('صورة.jpg', Buffer.from('not an image at all', 'utf8'))
    const recorder = await recordEnqueues()

    try {
      let caught: unknown = null
      try {
        await service.sendFile(actorFor(user), main.id, { ...upload, mimeType: 'image/jpeg' })
      } catch (error) {
        caught = error
      }
      assert.instanceOf(caught, InvalidWebChatFileException)
      assert.equal((caught as InvalidWebChatFileException).reason, 'type_mismatch')
      assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
      assert.lengthOf(recorder.calls, 0)
    } finally {
      recorder.restore()
    }
  })

  test('over the vault cap is refused before storing anything', async ({ assert }) => {
    await InstanceSetting.create({
      key: 'vault_max_file_size_bytes',
      value: { bytes: 10 },
      secretValueEncrypted: null,
    })
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-file-big@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const upload = await writeUpload('big.txt', Buffer.from('0123456789!', 'utf8'))

    let caught: unknown = null
    try {
      await service.sendFile(actorFor(user), main.id, upload)
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, InvalidWebChatFileException)
    assert.equal((caught as InvalidWebChatFileException).reason, 'too_large')
    assert.lengthOf(await Message.query().where('conversation_id', main.id), 0)
  })

  test("a file over Telegram's 20MB ceiling but within both caps is accepted from the site", async ({
    assert,
  }) => {
    await InstanceSetting.create({
      key: 'vault_max_file_size_bytes',
      value: { bytes: 100 * 1024 * 1024 },
      secretValueEncrypted: null,
    })
    await InstanceSetting.create({
      key: 'file_understanding_max_input_bytes',
      value: { bytes: 30 * 1024 * 1024 },
      secretValueEncrypted: null,
    })
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const understanding = await app.container.make(FileUnderstandingService)
    const user = await makeUser('webchat-file-20mb@test.local')
    const main = await conversations.getOrProvisionMain(user.id)
    const bytes = Buffer.alloc(21 * 1024 * 1024, 'x')
    const upload = await writeUpload('big.txt', bytes)
    const recorder = await recordEnqueues()

    try {
      const message = await service.sendFile(actorFor(user), main.id, upload)
      assert.equal(message.inputType, 'file')
      const tempStat = await stat(chatAttachmentTempPath(message.id))
      assert.equal(tempStat.size, bytes.length)
      await understanding.cleanupChatAttachmentTemp([message.id])
    } finally {
      recorder.restore()
    }
  })

  test('posting a file to a channel conversation is refused as not-found', async ({ assert }) => {
    const service = await app.container.make(WebChatService)
    const conversations = await app.container.make(ConversationService)
    const user = await makeUser('webchat-file-channel@test.local')
    const identity = await makeIdentity(user, 'webchat-file-channel-1')
    const channel = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
    )
    const upload = await writeUpload('note.txt', Buffer.from('hi', 'utf8'))

    await assert.rejects(
      () => service.sendFile(actorFor(user), channel.id, upload),
      ConversationNotFoundException
    )
    assert.lengthOf(await Message.query().where('conversation_id', channel.id), 0)
  })
})
