import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway, { encryptAiProviderKey } from '#contracts/ai_gateway'
import Memory from '#models/memory'
import MemoryEmbedding from '#models/memory_embedding'
import Message from '#models/message'
import Conversation from '#models/conversation'
import ActivityLog from '#models/activity_log'
import DeletionRequest from '#models/deletion_request'
import UserKey from '#models/user_key'
import UserSecret from '#models/user_secret'
import ChannelIdentity from '#models/channel_identity'
import Task from '#models/task'
import MemoryImport from '#models/memory_import'
import Goal from '#models/goal'
import AssistantIdea from '#models/assistant_idea'
import Notification from '#models/notification'
import Reminder from '#models/reminder'
import Monitor from '#models/monitor'
import Feed from '#models/feed'
import FeedItem from '#models/feed_item'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import GoalService from '#services/tasks/goal_service'
import { ideaDedupeHash } from '#services/tasks/assistant_ideas_service'
import AssistantProfile from '#models/assistant_profile'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import MemoryService from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import ConversationService from '#services/conversations/conversation_service'
import ErasureService from '#services/privacy/erasure_service'
import VaultService from '#services/vault/vault_service'
import VaultFile from '#models/vault_file'
import DeviceService from '#services/account/device_service'
import { ForgetTool } from '#agent/tools/forget_tool'
import { telegramInboundJob } from '#jobs/channels/telegram_inbound_job'
import { retentionPurgeJob } from '#jobs/privacy/retention_purge_job'
import { temporaryPurgeJob } from '#jobs/privacy/temporary_purge_job'
import { deletionExpiryJob } from '#jobs/privacy/deletion_expiry_job'
import { ChannelSender } from '#contracts/channel_sender'
import UserRecipientService from '#services/account/user_recipient_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'
import { FakeEmbeddingGateway } from '../../unit/memory/fake_embedding_gateway.ts'

type Cleanup = (callback: () => void | Promise<void>) => void

class RecordingSender extends ChannelSender {
  answers: Array<{ callbackId: string; text?: string }> = []

  async sendText() {
    return { externalMessageId: '1' }
  }

  async editText() {}

  async sendTyping() {}

  async deleteMessage() {}

  async answerCallbackQuery(callbackId: string, text?: string) {
    this.answers.push({ callbackId, text })
  }
}

async function authSessionFor(
  user: User,
  extra: Record<string, unknown> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string, locale = 'en'): Promise<User> {
  return User.create({ fullName: 'Erasure Tester', email, password: 'secret-password', locale })
}

async function setupEmbeddingModel(cleanup: Cleanup): Promise<void> {
  const provider = await AiProvider.create({
    name: 'Erasure Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-erasure-model',
    capabilities: ['embedding'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: null,
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  const gateway = new FakeEmbeddingGateway()
  gateway.modelId = model.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
}

async function makeMainConversation(
  userId: string
): Promise<{ conversations: ConversationService; conversation: Conversation }> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await conversations.getOrProvisionMain(userId)
  return { conversations, conversation }
}

const SENTINEL = 'SENTINEL-ERASURE-SECRET-42'

test.group('Erasure service + dashboard (K046)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('item forget removes memory + derived sibling + embedding in one tx, recall misses, log is content-free, purge_before = +30d', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-item@test.local')
    const memories = await app.container.make(MemoryService)
    const recall = await app.container.make(MemoryRecallService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    const source = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: `I prefer oat milk and ${SENTINEL}`,
      }
    )
    const fact = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'preference',
        content: `Prefers oat milk ${SENTINEL}`,
        source: 'chat',
        sourceMessageId: source.id,
      }
    )
    const derived = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'Drinks coffee every morning',
        source: 'chat',
        sourceMessageId: source.id,
      }
    )
    const unrelated = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'Lives in Cairo near the river', source: 'dashboard' }
    )
    assert.isNotNull(
      await MemoryEmbedding.query().where('memory_id', fact.id).first(),
      'embedding exists before forget'
    )
    const hitsBefore = await recall.recall(user.id, 'oat milk')
    assert.isTrue(hitsBefore.some((hit) => hit.id === fact.id))

    const response = await client
      .post(`/memory/${fact.id}/forget`)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    assert.isNull(await Memory.find(fact.id), 'target memory gone')
    assert.isNull(await Memory.find(derived.id), 'derived sibling gone (FGT-05)')
    assert.isNotNull(await Memory.find(unrelated.id), 'unrelated memory stays')
    assert.isNull(
      await MemoryEmbedding.query().where('memory_id', fact.id).first(),
      'embedding gone in same tx (VEC-06)'
    )
    const hitsAfter = await recall.recall(user.id, 'oat milk')
    assert.isFalse(
      hitsAfter.some((hit) => hit.id === fact.id),
      'forgotten fact never recalled again (AC2)'
    )

    const proof = await DeletionRequest.query().where('user_id', user.id).first()
    assert.exists(proof)
    assert.equal(proof!.scope, 'item')
    assert.equal(proof!.status, 'applied')
    assert.exists(proof!.appliedAt)
    assert.exists(proof!.purgeBefore)
    assert.equal(
      proof!.purgeBefore!.diff(proof!.appliedAt!, 'days').days,
      30,
      'purge_before = applied_at + 30d (FGT-04)'
    )
    assert.isFalse(
      JSON.stringify(proof!.target).includes(SENTINEL),
      'proof target holds ids only, never content'
    )

    const logs = await ActivityLog.query().where('user_id', user.id)
    const erasureLog = logs.find((row) => row.action === 'privacy.erased')
    assert.exists(erasureLog, 'exactly the content-free erasure line')
    assert.equal(erasureLog!.params.scope, 'item')
    assert.isFalse(
      JSON.stringify(erasureLog!.params).includes(SENTINEL),
      'log line carries scope/counts only (FGT-06)'
    )
  })

  test('topic preview deletes nothing before confirm; confirm erases exactly the preview set (dashboard flow)', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-topic@test.local')
    const memories = await app.container.make(MemoryService)
    const old1 = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'The old work meetings were long', source: 'chat' }
    )
    const old2 = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'Old work laptop was heavy', source: 'chat' }
    )
    const keep = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'Enjoys weekend hiking trips', source: 'chat' }
    )

    const posted = await client
      .post('/privacy/forget/topic')
      .form({ topicText: 'old work' })
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    posted.assertStatus(302)
    const location = posted.response.headers.location as string
    assert.include(location, '/privacy/forget/')

    // Nothing deleted before confirm (FGT-03).
    assert.isNotNull(await Memory.find(old1.id))
    assert.isNotNull(await Memory.find(old2.id))

    const page = await client
      .get(location)
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('privacy/forget_preview')
    const preview = page.inertiaProps.preview as {
      scope: string
      items: Array<{ id: string }>
      counts: { memories: number }
    }
    assert.equal(preview.scope, 'topic')
    assert.deepEqual(
      preview.items.map((item) => item.id).sort(),
      [old1.id, old2.id].sort(),
      'preview is the exact topic set'
    )
    assert.equal(preview.counts.memories, 2)
    const requestId = page.inertiaProps.deletionRequestId as string

    const confirmed = await client
      .post(`/privacy/forget/${requestId}/confirm`)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    confirmed.assertStatus(302)
    assert.isNull(await Memory.find(old1.id))
    assert.isNull(await Memory.find(old2.id))
    assert.isNotNull(await Memory.find(keep.id), 'unrelated memory untouched')
    const proof = await DeletionRequest.find(requestId)
    assert.equal(proof!.status, 'applied')
  })

  test('conversation preview lists messages + derived memories; confirm erases the conversation set', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-conv@test.local')
    const memories = await app.container.make(MemoryService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    const msg = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: 'My dentist appointment is on Sunday',
      }
    )
    const learned = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'commitment',
        content: 'Dentist appointment on Sunday',
        source: 'chat',
        sourceMessageId: msg.id,
      }
    )

    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Conversation task title',
      status: 'completed',
      plan: null,
      pausedReason: null,
      startedAt: null,
      finishedAt: null,
      unitsSpent: '0',
    })

    const posted = await client
      .post(`/privacy/forget/conversation/${conversation.id}`)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    posted.assertStatus(302)
    assert.isNotNull(await Conversation.find(conversation.id), 'nothing deleted at preview')

    const location = posted.response.headers.location as string
    const page = await client
      .get(location)
      .withSession(await authSessionFor(user))
      .withInertia()
    const preview = page.inertiaProps.preview as {
      items: Array<{ kind: string; id: string }>
      counts: { messages: number; memories: number; conversations: number; tasks: number }
    }
    assert.isTrue(
      preview.items.some((item) => item.kind === 'conversation' && item.id === conversation.id)
    )
    assert.isTrue(preview.items.some((item) => item.kind === 'message' && item.id === msg.id))
    assert.isTrue(preview.items.some((item) => item.kind === 'memory' && item.id === learned.id))
    assert.equal(preview.counts.messages, 1)
    assert.equal(preview.counts.memories, 1)
    assert.equal(preview.counts.tasks, 1, 'tasks counted in conversation preview (R6)')
    assert.isTrue(
      preview.items.some((item) => item.kind === 'task' && item.id === task.id),
      'task listed as an erased record (R6)'
    )

    const requestId = page.inertiaProps.deletionRequestId as string
    await client
      .post(`/privacy/forget/${requestId}/confirm`)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    assert.isNull(await Conversation.find(conversation.id))
    assert.isNull(await Message.find(msg.id))
    assert.isNull(await Memory.find(learned.id), 'derived memory erased with conversation')
  })

  test('conversation confirm recomputes derived set at confirm time (R5)', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-r5@test.local')
    const memories = await app.container.make(MemoryService)
    const erasures = await app.container.make(ErasureService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    const msg1 = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: conversation.id, role: 'user', inputType: 'text', content: 'first part' }
    )
    const mem1 = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'learned from first part',
        source: 'chat',
        sourceMessageId: msg1.id,
      }
    )
    const preview = await erasures.createPendingPreview(user.id, 'conversation', {
      conversationId: conversation.id,
    })
    assert.equal(preview.counts.messages, 1)

    // Added AFTER the preview: must still be erased at confirm (R5).
    const msg2 = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: conversation.id, role: 'user', inputType: 'text', content: 'added later' }
    )
    const mem2 = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'learned from the later message',
        source: 'chat',
        sourceMessageId: msg2.id,
      }
    )

    const result = await erasures.confirmPending(
      { userId: user.id, via: 'dashboard' },
      preview.deletionRequestId!
    )
    assert.equal(result.counts.messages, 2, 'confirm counts include the later message')
    assert.isNull(await Conversation.find(conversation.id))
    assert.isNull(await Message.find(msg1.id))
    assert.isNull(await Message.find(msg2.id), 'later message erased (R5)')
    assert.isNull(await Memory.find(mem1.id))
    assert.isNull(await Memory.find(mem2.id), 'later derived memory erased (R5)')

    // N2: the unioned ids are persisted onto the proof target.
    const proof = await DeletionRequest.find(preview.deletionRequestId!)
    const target = proof!.target as {
      memoryIds?: string[]
      messageIds?: string[]
      conversationIds?: string[]
    }
    assert.include(target.messageIds ?? [], msg2.id, 'proof target holds the later message id (N2)')
    assert.include(target.memoryIds ?? [], mem2.id, 'proof target holds the later memory id (N2)')
    assert.include(target.memoryIds ?? [], mem1.id)
    assert.include(target.conversationIds ?? [], conversation.id)
  })

  test('card-initiated confirm: conversation lands on chats index, topic goes back (R13+N1)', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-r13@test.local')
    const erasures = await app.container.make(ErasureService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: conversation.id, role: 'user', inputType: 'text', content: 'chat message' }
    )
    const preview = await erasures.createPendingPreview(user.id, 'conversation', {
      conversationId: conversation.id,
    })
    const referer = `/chats/${conversation.id}`
    const response = await client
      .post(`/privacy/forget/${preview.deletionRequestId}/confirm`)
      .header('referer', referer)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    // N1: the conversation is gone — landing on the chats INDEX, not
    // back on the just-erased conversation (which would 404).
    assert.equal(response.response.headers.location, '/chats')
    assert.isNull(await Conversation.find(conversation.id), 'confirm still executed')

    // Topic-scope card confirm from a chats page still goes back there.
    const memories = await app.container.make(MemoryService)
    const { conversation: chatsHome } = await makeMainConversation(user.id)
    await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'R13 topic gardening notes', source: 'chat' }
    )
    const topicPreview = await erasures.createPendingPreview(user.id, 'topic', {
      topicText: 'gardening',
    })
    const topicResponse = await client
      .post(`/privacy/forget/${topicPreview.deletionRequestId}/confirm`)
      .header('referer', `/chats/${chatsHome.id}`)
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    topicResponse.assertStatus(302)
    assert.include(
      topicResponse.response.headers.location as string,
      `/chats/${chatsHome.id}`,
      'topic card confirm redirects back to the chat (R13)'
    )
  })

  test('everything: stale re-auth refused; fresh confirm wipes data but user, auth, activity and proof survive', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-everything@test.local')
    const memories = await app.container.make(MemoryService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: conversation.id, role: 'user', inputType: 'text', content: 'hello there' }
    )
    const memory = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'Likes mint tea in the evening', source: 'chat' }
    )
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-everything-1',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const key = await UserKey.create({
      userId: user.id,
      version: 1,
      keyProvider: 'env',
      wrappedKey: Buffer.alloc(56, 1),
      nonce: Buffer.alloc(24, 2),
      masterKeyRef: null,
      status: 'active',
    })
    await UserSecret.create({
      userId: user.id,
      userKeyId: key.id,
      kind: 'api_key',
      label: 'test key',
      allowedHost: 'example.com',
      ciphertext: Buffer.from('ciphertext-bytes'),
      nonce: Buffer.alloc(24, 3),
      aiProviderId: null,
      connectionId: null,
      expiresAt: null,
      rotatedAt: null,
    })
    await db.rawQuery('INSERT INTO user_preferences (user_id) VALUES (?)', [user.id])
    await db.rawQuery(
      `INSERT INTO memory_imports (user_id, candidates, status, saved_count, expires_at)
       VALUES (?, ?::jsonb, 'review', 0, now() + interval '1 hour')`,
      [user.id, JSON.stringify([{ type: 'fact', content: 'imported fact', sensitive: false }])]
    )
    await AssistantProfile.create({
      userId: user.id,
      assistantName: 'Tester',
      avatarPreset: 'default',
      personalityPresetId: null,
      stylePresetId: null,
      customDescription: 'Tester profile',
      avatarFileId: null,
    })
    const documents = await app.container.make(AssistantDocumentService)
    await documents.save({ userId: user.id, via: 'dashboard' }, 'soul', { content: 'Erase me.' })
    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Everything task',
      status: 'completed',
      plan: null,
      pausedReason: null,
      startedAt: null,
      finishedAt: null,
      unitsSpent: '0',
    })

    // Stale re-auth: refused, nothing created or erased.
    const stale = await client
      .post('/privacy/forget/everything')
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    assert.include([302, 403], stale.status(), 'stale re-auth is refused')
    assert.isNotNull(await Memory.find(memory.id), 'stale attempt erased nothing')
    assert.equal(
      await DeletionRequest.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )

    // Fresh re-auth: preview created, then confirm wipes the data scope.
    const fresh = await client
      .post('/privacy/forget/everything')
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .withCsrfToken()
      .redirects(0)
    fresh.assertStatus(302)
    const location = fresh.response.headers.location as string
    const requestId = location.split('/').pop() as string

    const page = await client
      .get(location)
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .withInertia()
    const preview = page.inertiaProps.preview as { counts: Record<string, number> }
    assert.equal(preview.counts.memories, 1)
    assert.equal(preview.counts.conversations, 1)
    assert.equal(preview.counts.secrets, 1)
    assert.equal(preview.counts.identities, 1)
    assert.equal(preview.counts.preferences, 1)
    assert.equal(preview.counts.imports, 1, 'memory_imports counted (R7)')
    assert.equal(preview.counts.profiles, 1, 'assistant profile counted (R7)')
    assert.equal(preview.counts.tasks, 1, 'tasks counted (R6)')

    await client
      .post(`/privacy/forget/${requestId}/confirm`)
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .withCsrfToken()
      .redirects(0)

    assert.isNull(await Memory.find(memory.id), 'memories wiped')
    assert.isNull(await Conversation.find(conversation.id), 'conversations wiped')
    assert.equal(
      await Message.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )
    assert.equal(
      await UserSecret.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0,
      'secret values wiped'
    )
    assert.equal(
      await ChannelIdentity.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0,
      'channel identities wiped'
    )
    const prefs = await db.rawQuery(
      'SELECT COUNT(*) AS total FROM user_preferences WHERE user_id = ?',
      [user.id]
    )
    const prefRows = (
      Array.isArray(prefs) ? prefs : (prefs as { rows: Array<Record<string, unknown>> }).rows
    ) as Array<Record<string, unknown>>
    assert.equal(Number(prefRows[0].total), 0, 'preferences reset')
    assert.isNull(await Task.find(task.id), 'tasks erased with their conversation (R6)')
    assert.equal(
      await MemoryImport.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0,
      'memory_imports wiped (R7)'
    )
    assert.isNull(await AssistantProfile.find(user.id), 'assistant profile wiped (R7)')
    assert.deepEqual(await documents.storedTexts(user.id), {}, 'SOUL and STYLE wiped (K130)')
    assert.lengthOf(await documents.listVersions(user.id, 'soul'), 0)

    // Survivors by design: user row, auth, activity proof, deletion proof.
    assert.isNotNull(await User.find(user.id), 'user row intact (not account closure)')
    const proof = await DeletionRequest.find(requestId)
    assert.exists(proof, 'deletion proof survives everything erasure')
    assert.equal(proof!.status, 'applied')
    assert.isString(
      (proof!.target as Record<string, unknown>).completedAt,
      'everything completion marker stamped (R9)'
    )
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'privacy.erased')
    assert.lengthOf(logs, 1, 'exactly one content-free activity line')
  })

  test('everything: goals and assistant ideas wiped with their linked task; other user untouched (K054-R5)', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k054-r5@test.local')
    const other = await createUser('k054-r5-other@test.local')
    const goals = await app.container.make(GoalService)
    const conversations = await app.container.make(ConversationService)
    const allCategories = await goals.listAllCategories()
    const health = allCategories.find((c) => c.key === 'health')!

    async function seedPlannerData(owner: User) {
      const goal = await Goal.create({
        userId: owner.id,
        categoryId: health.id,
        title: 'Run a 10k',
        status: 'active',
        progressPercent: 0,
        reportEvery: '7 days',
        nextReportAt: null,
      })
      const conversation = await conversations.getOrProvisionMain(owner.id)
      const task = await Task.create({
        userId: owner.id,
        conversationId: conversation.id,
        goalId: goal.id,
        title: 'Started from an idea',
        status: 'queued',
        plan: null,
        pausedReason: null,
        startedAt: null,
        finishedAt: null,
        unitsSpent: '0',
      })
      const idea = await AssistantIdea.create({
        userId: owner.id,
        category: 'health',
        title: 'Train for the 10k',
        body: 'A plan fits your goal.',
        proposedAction: {
          kind: 'task',
          draft: { steps: [{ kind: 'model', title: 'Plan the week' }] },
        },
        status: 'started',
        snoozedUntil: null,
        startedTaskId: task.id,
        startedGoalId: goal.id,
        dedupeHash: ideaDedupeHash('Train for the 10k', 'task'),
        expiresAt: DateTime.now().plus({ days: 14 }),
      })
      const notification = await Notification.create({
        userId: owner.id,
        kind: 'task.completed',
        payload: { taskId: task.id },
        urgent: false,
        groupKey: null,
        deliverAfter: DateTime.now(),
        deliveredAt: null,
      })
      const reminder = await Reminder.create({
        userId: owner.id,
        conversationId: conversation.id,
        kind: 'self',
        body: 'Seeded reminder',
        recurrence: null,
        timezone: 'UTC',
        nextFireAt: DateTime.now().plus({ days: 1 }),
        snoozedUntil: null,
        approvalId: null,
        status: 'active',
      })
      const monitor = await Monitor.create({
        userId: owner.id,
        kind: 'date',
        condition: { label: 'Seeded monitor' },
        connectionId: null,
        targetUrl: null,
        checkEvery: '1 day',
        nextCheckAt: DateTime.now().plus({ days: 1 }),
        endsAt: DateTime.now().plus({ days: 30 }),
        lastStateHash: null,
        lastStateText: null,
        expiryAskedAt: null,
        standingApprovalId: null,
        status: 'active',
      })
      const feed = await Feed.create({
        userId: owner.id,
        prompt: 'AI news',
        sources: JSON.stringify([{ url: 'https://example.com/feed.xml' }]) as never,
        refreshEvery: '1 day',
        status: 'active',
        lastRefreshedAt: null,
        nextRefreshAt: null,
      })
      const feedItem = await FeedItem.create({
        userId: owner.id,
        title: 'Seeded feed item',
        summary: 'Seeded summary',
        sourceName: 'Example',
        sourceUrl: 'https://example.com/story',
        imageUrl: null,
        dedupeHash: Buffer.from('2'.repeat(64), 'hex'),
        discussedConversationId: null,
        publishedAt: DateTime.now(),
        fetchedAt: DateTime.now(),
      })
      return { goal, task, idea, notification, reminder, monitor, feed, feedItem }
    }

    const mine = await seedPlannerData(user)
    const theirs = await seedPlannerData(other)

    const fresh = await client
      .post('/privacy/forget/everything')
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .withCsrfToken()
      .redirects(0)
    fresh.assertStatus(302)
    const requestId = (fresh.response.headers.location as string).split('/').pop() as string
    await client
      .post(`/privacy/forget/${requestId}/confirm`)
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .withCsrfToken()
      .redirects(0)

    assert.isNull(await Goal.find(mine.goal.id), 'goals wiped by everything erasure (K054-R5)')
    assert.isNull(
      await AssistantIdea.find(mine.idea.id),
      'ideas wiped by everything erasure (K054-R5)'
    )
    assert.isNull(await Task.find(mine.task.id), 'linked task erased with its conversation')
    assert.isNull(
      await Notification.find(mine.notification.id),
      'notifications wiped by everything erasure (K053)'
    )
    assert.isNotNull(await Goal.find(theirs.goal.id), 'other user goal untouched')
    assert.isNotNull(await AssistantIdea.find(theirs.idea.id), 'other user idea untouched')
    assert.isNotNull(await Task.find(theirs.task.id), 'other user task untouched')
    assert.isNotNull(
      await Notification.find(theirs.notification.id),
      'other user notification untouched'
    )
    assert.isNull(
      await Reminder.find(mine.reminder.id),
      'reminders wiped by everything erasure (K055)'
    )
    assert.isNotNull(await Reminder.find(theirs.reminder.id), 'other user reminder untouched')
    assert.isNull(
      await Monitor.find(mine.monitor.id),
      'monitors wiped by everything erasure (K057)'
    )
    assert.isNotNull(await Monitor.find(theirs.monitor.id), 'other user monitor untouched')
    assert.isNull(await Feed.find(mine.feed.userId), 'feed wiped by everything erasure (K058)')
    assert.isNull(
      await FeedItem.find(mine.feedItem.id),
      'feed items wiped by everything erasure (K058)'
    )
    assert.isNotNull(await Feed.find(theirs.feed.userId), 'other user feed untouched')
    assert.isNotNull(await FeedItem.find(theirs.feedItem.id), 'other user feed item untouched')
  })

  test('foreign ids 404 everywhere (item, preview page, confirm)', async ({
    assert,
    cleanup,
    client,
  }) => {
    await setupEmbeddingModel(cleanup)
    const owner = await createUser('k046-owner@test.local')
    const stranger = await createUser('k046-stranger@test.local')
    const memories = await app.container.make(MemoryService)
    const foreignMemory = await memories.create(
      { userId: stranger.id, via: 'dashboard' },
      { type: 'fact', content: 'Stranger fact about sailing', source: 'dashboard' }
    )
    const erasures = await app.container.make(ErasureService)
    const foreignPreview = await erasures.createPendingPreview(stranger.id, 'topic', {
      topicText: 'sailing',
    })

    const itemPost = await client
      .post(`/memory/${foreignMemory.id}/forget`)
      .withSession(await authSessionFor(owner))
      .withCsrfToken()
      .redirects(0)
    itemPost.assertStatus(404)

    const pageGet = await client
      .get(`/privacy/forget/${foreignPreview.deletionRequestId}`)
      .withSession(await authSessionFor(owner))
      .withCsrfToken()
      .redirects(0)
    pageGet.assertStatus(404)

    const confirmPost = await client
      .post(`/privacy/forget/${foreignPreview.deletionRequestId}/confirm`)
      .withSession(await authSessionFor(owner))
      .withCsrfToken()
      .redirects(0)
    confirmPost.assertStatus(404)
    assert.isNotNull(await Memory.find(foreignMemory.id), 'foreign data untouched')
  })

  test('file scope (post-K049): missing file 404s; uploaded file erases row + bytes via the seam', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-file@test.local')
    const erasures = await app.container.make(ErasureService)

    // Post-K049 the vault table exists: a nonexistent file is a plain
    // not-found (the typed vault_unavailable state only fires when the
    // table itself is absent, pre-K049).
    resetVaultFilesTableProbe()
    let notFound = false
    try {
      await erasures.preview(user.id, 'file', { fileId: randomUUID() })
    } catch {
      notFound = true
    }
    assert.isTrue(notFound, 'nonexistent vault file previews as not-found')

    const storageDir = join(tmpdir(), `k046-vault-${randomUUID()}`)
    mkdirSync(storageDir, { recursive: true })
    const previousDir = process.env.VAULT_STORAGE_DIR
    process.env.VAULT_STORAGE_DIR = storageDir
    cleanup(async () => {
      if (previousDir === undefined) {
        delete process.env.VAULT_STORAGE_DIR
      } else {
        process.env.VAULT_STORAGE_DIR = previousDir
      }
      rmSync(storageDir, { recursive: true, force: true })
    })

    const vault = await app.container.make(VaultService)
    const data = Buffer.from('encrypted-bytes')
    async function* fileChunks() {
      yield data
    }
    const uploaded = await vault.upload(
      { userId: user.id, via: 'dashboard' },
      {
        name: 'file1.bin',
        mimeType: 'application/octet-stream',
        declaredSizeBytes: data.length,
        source: fileChunks(),
        folderId: null,
      }
    )
    resetVaultFilesTableProbe()
    const present = await erasures.preview(user.id, 'file', { fileId: uploaded.id })
    assert.isNull(present.unavailable)
    assert.lengthOf(present.items, 1)
    assert.equal(present.items[0].kind, 'file')
    assert.equal(present.items[0].id, uploaded.id)

    const result = await erasures.eraseImmediate({ userId: user.id, via: 'dashboard' }, 'file', {
      fileId: uploaded.id,
    })
    assert.isFalse(result.unavailable)
    assert.isNull(await VaultFile.find(uploaded.id), 'vault row deleted in tx')
    const remaining: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          walk(join(dir, entry.name))
        } else {
          remaining.push(entry.name)
        }
      }
    }
    walk(storageDir)
    assert.lengthOf(remaining, 0, 'bytes deleted via seam after tx')
  })

  test('chat tool: topic previews a card and waits; telegram yes erases, no cancels', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-tool@test.local')
    const other = await createUser('k046-tool-other@test.local')
    const memories = await app.container.make(MemoryService)
    const erasures = await app.container.make(ErasureService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    const target = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'The old work calendar was packed', source: 'chat' }
    )
    const keepAfterCancel = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'Old work shoes are worn out', source: 'chat' }
    )

    const tool = new ForgetTool(async () => ({
      erasure: erasures,
      conversations,
      outbound: await app.container.make(OutboundDeliveryService),
      recipients: await app.container.make(UserRecipientService),
    }))
    const ctx = {
      userId: user.id,
      conversationId: conversation.id,
      taskId: randomUUID(),
      signal: new AbortController().signal,
    }
    const outcome = (await tool.execute(ctx, {
      scope: 'topic',
      topicText: 'old work',
    })) as { outcome: string; deletionRequestId: string; counts: { memories: number } }
    assert.equal(outcome.outcome, 'preview_pending')
    assert.equal(outcome.counts.memories, 2)
    assert.isNotNull(await Memory.find(target.id), 'topic tool deletes nothing before confirm')

    const history = await conversations.getHistory(user.id, conversation.id, { limit: 10 })
    const cardMessage = history.find(
      (row) => row.card && (row.card as { type?: string }).type === 'forget_confirm'
    )
    assert.exists(cardMessage, 'forget_confirm card message appended')
    assert.equal((cardMessage!.card as { id?: string }).id, outcome.deletionRequestId)

    // R1: card state carries the exact capped set + localized scope (R10).
    const cardState = await erasures.getCardState(user.id, outcome.deletionRequestId)
    assert.exists(cardState)
    assert.equal(cardState!.status, 'pending')
    assert.include(cardState!.title, 'A topic', 'scope token localized (R10)')
    assert.isTrue(
      cardState!.items.some((item) => item.label.includes('The old work calendar')),
      'card lists exact preview items, not just counts (R1)'
    )
    assert.equal(cardState!.overflowCount, 0)

    // Telegram routing: identity + recording sender (K044 pattern).
    await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-tool-1',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const sender = new RecordingSender()
    app.container.swap(ChannelSender, () => sender)
    cleanup(() => app.container.restore(ChannelSender))
    const payload = (decision: string, requestId: string, userId: string, externalId: string) => ({
      userId,
      conversationId: conversation.id,
      channel: 'telegram',
      externalUserId: externalId,
      externalChatId: externalId,
      externalMessageId: '88',
      kind: 'callback' as const,
      callbackData: `forget_confirm:${decision}:${requestId}`,
      callbackId: 'cb-forget-1',
    })
    // Foreign press: owner identity resolves, request belongs to other -> gone text only.
    const otherPreview = await erasures.createPendingPreview(other.id, 'topic', {
      topicText: 'anything',
    })
    await telegramInboundJob.handle(
      payload('yes', otherPreview.deletionRequestId!, user.id, 'ext-tool-1'),
      { version: 1 }
    )
    assert.isTrue(
      sender.answers.some((a) => a.text === "That request isn't available here."),
      'foreign press answered not-available'
    )
    assert.isNotNull(await Memory.find(target.id))

    // Owner no: cancels, row dropped, memory stays.
    const second = (await tool.execute(ctx, { scope: 'topic', topicText: 'old work' })) as {
      deletionRequestId: string
    }
    await telegramInboundJob.handle(
      payload('no', second.deletionRequestId, user.id, 'ext-tool-1'),
      {
        version: 1,
      }
    )
    assert.isTrue(sender.answers.some((a) => a.text === 'Kept — nothing was erased.'))
    assert.isNull(
      await DeletionRequest.find(second.deletionRequestId),
      'cancelled pending row dropped'
    )
    assert.isNotNull(await Memory.find(keepAfterCancel.id))

    // Owner yes: erases exactly the previewed set.
    await telegramInboundJob.handle(
      payload('yes', outcome.deletionRequestId, user.id, 'ext-tool-1'),
      { version: 1 }
    )
    assert.isTrue(
      sender.answers.some((a) => a.text === 'Forgotten. It will not appear in future replies.')
    )
    assert.isNull(await Memory.find(target.id), 'telegram confirm erased the topic set')
    assert.isNull(await Memory.find(keepAfterCancel.id))

    // R1: on a channel conversation the Telegram ask carries the
    // APP_URL-built preview URL (SO-12).
    const sentTexts: string[] = []
    const fakeOutbound = Object.create(OutboundDeliveryService.prototype) as OutboundDeliveryService
    fakeOutbound.findOutboundIdentityById = (async () => ({ id: 'identity-1' })) as never
    fakeOutbound.send = (async (...args: unknown[]) => {
      sentTexts.push(args[1] as string)
      return {}
    }) as never
    app.container.swap(OutboundDeliveryService, () => fakeOutbound)
    cleanup(() => app.container.restore(OutboundDeliveryService))
    const channelIdentity = await ChannelIdentity.query()
      .where('external_id', 'ext-tool-1')
      .firstOrFail()
    const channelConversation = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, channelIdentity.id, trx)
    )
    const channelOutcome = (await tool.execute(
      {
        userId: user.id,
        conversationId: channelConversation.id,
        taskId: randomUUID(),
        signal: new AbortController().signal,
      },
      { scope: 'topic', topicText: 'old work' }
    )) as { outcome: string; deletionRequestId: string }
    assert.equal(channelOutcome.outcome, 'preview_pending')
    assert.isTrue(
      sentTexts.some((text) =>
        text.includes(`/privacy/forget/${channelOutcome.deletionRequestId}`)
      ),
      'telegram ask text contains the preview URL (R1)'
    )

    // R4: contentMatch — exactly one strong match erases immediately…
    const zebra = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'The unique zebra stays at the zoo', source: 'chat' }
    )
    const zebraOutcome = (await tool.execute(ctx, {
      scope: 'item',
      contentMatch: 'unique zebra',
    })) as { outcome: string; counts: { memories: number } }
    assert.equal(zebraOutcome.outcome, 'erased', 'single strong contentMatch erases (R4)')
    assert.isNull(await Memory.find(zebra.id))

    // …zero or several matches fall back to the confirm preview.
    const bannerA = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'The shared banner alpha hangs', source: 'chat' }
    )
    const bannerB = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'The shared banner beta hangs', source: 'chat' }
    )
    const multiOutcome = (await tool.execute(ctx, {
      scope: 'item',
      contentMatch: 'shared banner',
    })) as { outcome: string; counts: { memories: number } }
    assert.equal(multiOutcome.outcome, 'preview_pending', 'multiple matches preview (R4)')
    assert.equal(multiOutcome.counts.memories, 2)
    assert.isNotNull(await Memory.find(bannerA.id), 'nothing erased before confirm')
    assert.isNotNull(await Memory.find(bannerB.id))

    const zeroOutcome = (await tool.execute(ctx, {
      scope: 'item',
      contentMatch: 'nonexistent qqqzzz',
    })) as { outcome: string; counts: { memories: number } }
    assert.equal(zeroOutcome.outcome, 'preview_pending', 'zero matches preview, not error (R4)')
    assert.equal(zeroOutcome.counts.memories, 0)
  })

  test('card state caps items at 10 with overflowCount (R1)', async ({ assert, cleanup }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-overflow@test.local')
    const memories = await app.container.make(MemoryService)
    const erasures = await app.container.make(ErasureService)
    for (let index = 0; index < 12; index++) {
      await memories.create(
        { userId: user.id, via: 'dashboard' },
        { type: 'fact', content: `overflow topic item ${index}`, source: 'chat' }
      )
    }
    const preview = await erasures.createPendingPreview(user.id, 'topic', {
      topicText: 'overflow topic',
    })
    const state = await erasures.getCardState(user.id, preview.deletionRequestId!)
    assert.exists(state)
    assert.lengthOf(state!.items, 10)
    assert.equal(state!.overflowCount, 2)
  })
})

test.group('Retention, temporary and expiry jobs (K046)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('retention purge deletes old messages + dedupe keys but memories remain', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-retention@test.local')
    const memories = await app.container.make(MemoryService)
    const { conversations, conversation } = await makeMainConversation(user.id)
    await db.rawQuery(
      'INSERT INTO user_preferences (user_id, message_retention_days) VALUES (?, ?)',
      [user.id, 30]
    )
    const oldMsg = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: 'ancient message',
      }
    )
    const freshMsg = await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: conversation.id, role: 'user', inputType: 'text', content: 'fresh message' }
    )
    await db.rawQuery("UPDATE messages SET created_at = now() - interval '40 days' WHERE id = ?", [
      oldMsg.id,
    ])
    await db.rawQuery(
      `INSERT INTO message_dedupe_keys (channel, external_chat_id, external_message_id, user_id, conversation_id, message_id)
       VALUES ('telegram', 'chat-1', 'ext-old-1', ?, ?, ?)`,
      [user.id, conversation.id, oldMsg.id]
    )
    // K084: a reaction on the purged message goes with it (no FK on the partitioned table).
    await db.rawQuery(
      `INSERT INTO message_reactions (user_id, conversation_id, message_id, message_created_at, actor, channel, emoji, fallback)
       SELECT user_id, conversation_id, id, created_at, 'user', 'telegram', '👍', '👍' FROM messages WHERE id = ?`,
      [oldMsg.id]
    )
    const learned = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'Remembered from the old message',
        source: 'chat',
        sourceMessageId: oldMsg.id,
      }
    )

    await retentionPurgeJob.handle({}, { version: 1 })

    assert.isNull(await Message.find(oldMsg.id), 'old message purged past retention')
    assert.isNotNull(await Message.find(freshMsg.id), 'fresh message kept')
    assert.isNotNull(
      await Memory.find(learned.id),
      'memory built from purged message remains (PRV-07)'
    )
    const dedupe = await db.rawQuery(
      'SELECT channel FROM message_dedupe_keys WHERE external_message_id = ?',
      ['ext-old-1']
    )
    const dedupeRows = Array.isArray(dedupe) ? dedupe : (dedupe as { rows: unknown[] }).rows
    assert.lengthOf(dedupeRows as unknown[], 0, 'dedupe key purged in same tx')
    const reactions = await db.rawQuery('SELECT id FROM message_reactions WHERE message_id = ?', [
      oldMsg.id,
    ])
    const reactionRows = Array.isArray(reactions)
      ? reactions
      : (reactions as { rows: unknown[] }).rows
    assert.lengthOf(reactionRows as unknown[], 0, 'reactions purged with their message')
  })

  test('temporary purge: idle sweeper purges contents + row', async ({ assert, cleanup }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-temp@test.local')
    const conversations = await app.container.make(ConversationService)
    const erasures = await app.container.make(ErasureService)

    const temp = await conversations.createTemporaryConversation({
      userId: user.id,
      via: 'dashboard',
    })
    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      { conversationId: temp.id, role: 'user', inputType: 'text', content: 'temporary secret chat' }
    )
    // Idle 2 days: sweeper ends it.
    await db.rawQuery(
      "UPDATE conversations SET last_message_at = now() - interval '2 days', created_at = now() - interval '3 days' WHERE id = ?",
      [temp.id]
    )
    const swept = await erasures.purgeAbandonedTemporary()
    assert.equal(swept.conversations, 1)
    assert.isNull(await Conversation.find(temp.id), 'abandoned temporary purged by sweeper')
    assert.equal(
      await Message.query()
        .where('conversation_id', temp.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )

    const temp2 = await conversations.createTemporaryConversation({
      userId: user.id,
      via: 'dashboard',
    })
    await conversations.appendMessage(
      { userId: user.id, via: 'dashboard' },
      {
        conversationId: temp2.id,
        role: 'user',
        inputType: 'text',
        content: 'another temporary chat',
      }
    )
    // R8: sweeper-only mechanism — a fresh temporary survives it.
    await temporaryPurgeJob.handle({}, { version: 1 })
    assert.isNotNull(await Conversation.find(temp2.id), 'fresh temporary survives the sweeper')
  })

  test('backup-expiry closer flips applied requests past purge_before to purged', async ({
    assert,
    cleanup,
  }) => {
    await setupEmbeddingModel(cleanup)
    const user = await createUser('k046-closer@test.local')
    const memories = await app.container.make(MemoryService)
    const erasures = await app.container.make(ErasureService)
    const memory = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'fact', content: 'To be forgotten and closed', source: 'dashboard' }
    )
    const result = await erasures.eraseImmediate({ userId: user.id, via: 'dashboard' }, 'item', {
      memoryId: memory.id,
    })
    const proof = await DeletionRequest.find(result.deletionRequestId)
    assert.equal(proof!.status, 'applied')
    await db.rawQuery(
      "UPDATE deletion_requests SET purge_before = now() - interval '1 day' WHERE id = ?",
      [proof!.id]
    )

    await deletionExpiryJob.handle({}, { version: 1 })

    const closed = await DeletionRequest.find(result.deletionRequestId)
    assert.equal(closed!.status, 'purged', 'closer records the FGT-04 deadline')

    // R9: an everything row WITHOUT the completion marker (a crash
    // mid-chunks) never closes as purged, past deadline or not; one
    // WITH the marker does.
    const past = DateTime.now().minus({ days: 1 })
    const incomplete = await DeletionRequest.create({
      userId: user.id,
      scope: 'everything',
      target: {},
      status: 'applied',
      appliedAt: past,
      purgeBefore: past,
    })
    const completed = await DeletionRequest.create({
      userId: user.id,
      scope: 'everything',
      target: { completedAt: past.toISO() },
      status: 'applied',
      appliedAt: past,
      purgeBefore: past,
    })

    // R12: stale pending previews (>7d DB clock) are swept; fresh stay.
    const stale = await erasures.createPendingPreview(user.id, 'topic', {
      topicText: 'closure stale',
    })
    await db.rawQuery(
      "UPDATE deletion_requests SET created_at = now() - interval '8 days' WHERE id = ?",
      [stale.deletionRequestId]
    )
    const fresh = await erasures.createPendingPreview(user.id, 'topic', {
      topicText: 'closure fresh',
    })

    await deletionExpiryJob.handle({}, { version: 1 })

    assert.equal(
      (await DeletionRequest.find(incomplete.id))!.status,
      'applied',
      'incomplete everything stays applied past deadline (R9)'
    )
    assert.equal(
      (await DeletionRequest.find(completed.id))!.status,
      'purged',
      'completed everything closes at deadline (R9)'
    )
    assert.isNull(
      await DeletionRequest.find(stale.deletionRequestId!),
      'stale pending preview swept (R12)'
    )
    assert.isNotNull(
      await DeletionRequest.find(fresh.deletionRequestId!),
      'fresh pending preview kept (R12)'
    )
  })
})
