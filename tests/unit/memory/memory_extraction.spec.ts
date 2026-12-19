import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import ChannelIdentity from '#models/channel_identity'
import type Message from '#models/message'
import AiGateway, {
  encryptAiProviderKey,
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'
import { ChannelSender } from '#contracts/channel_sender'
import ConversationService from '#services/conversations/conversation_service'
import RunRepository from '#repositories/conversations/run_repository'
import ThemeService from '#services/appearance/theme_service'
import MemoryService from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import MemoryExtractionService, {
  isExplicitRememberInstruction,
} from '#services/memory/memory_extraction_service'
import { sanitizeBullJobId } from '#integrations/queue/bullmq_queue'
import MemorySavePolicy from '#services/memory/memory_save_policy'
import { memoryExtractionJob } from '#jobs/memory/memory_extraction_job'
import { telegramInboundJob } from '#jobs/channels/telegram_inbound_job'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'
import { fakeEmbeddingVector } from './fake_embedding_gateway.ts'

type Cleanup = (callback: () => void | Promise<void>) => void

/** Fake gateway: queued JSON generateText replies + deterministic embeddings. */
class FakeExtractionGateway extends AiGateway {
  modelId = 'fake-extraction-model-id'
  providerId = 'fake-extraction-provider'
  replies: string[] = []
  generateInputs: AiGenerateTextInput[] = []

  async embed(input: AiEmbedInput): Promise<AiEmbedResult> {
    return {
      embeddings: input.texts.map((text) => fakeEmbeddingVector(text)),
      embeddingDims: 1024,
      inputTokens: 10,
      outputTokens: 0,
      cachedTokens: 0,
      modelId: this.modelId,
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    this.generateInputs.push(input)
    const text = this.replies.shift() ?? '{"candidates":[]}'
    return {
      text,
      toolCalls: [],
      inputTokens: 20,
      outputTokens: 10,
      cachedTokens: 0,
      modelId: this.modelId,
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('streamText not used by extraction tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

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

async function setupGateway(cleanup: Cleanup): Promise<FakeExtractionGateway> {
  const provider = await AiProvider.create({
    name: 'Extraction Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: encryptAiProviderKey('fake-provider-key'),
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-extraction-model',
    capabilities: ['embedding', 'chat'],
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
  const gateway = new FakeExtractionGateway()
  gateway.modelId = model.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return gateway
}

async function createUser(email: string, locale = 'en'): Promise<User> {
  return User.create({ fullName: 'Extraction Tester', email, password: 'secret-password', locale })
}

interface Turn {
  conversationId: string
  runId: string
  userMessageId: string
  userMessageIds: string[]
  assistantMessageId: string
}

async function makeTurn(
  user: User,
  options: {
    kind?: 'main' | 'side' | 'temporary'
    userText: string
    assistantText?: string
  }
): Promise<Turn> {
  const conversations = await app.container.make(ConversationService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const kind = options.kind ?? 'main'
  const conversation =
    kind === 'main'
      ? await conversations.getOrProvisionMain(user.id)
      : kind === 'side'
        ? await conversations.createSideConversation(actor)
        : await conversations.createTemporaryConversation(actor)
  const userMessage = await conversations.appendMessage(actor, {
    conversationId: conversation.id,
    role: 'user',
    inputType: 'text',
    content: options.userText,
  })
  const assistantMessage = await conversations.appendMessage(
    { userId: user.id, via: 'job' },
    {
      conversationId: conversation.id,
      role: 'assistant',
      inputType: 'text',
      content: options.assistantText ?? 'Got it.',
    }
  )
  const runs = await app.container.make(RunRepository)
  const task = await db.transaction(async (trx) =>
    runs.createTask(
      {
        userId: user.id,
        conversationId: conversation.id,
        plan: { throughMessageId: userMessage.id },
      },
      trx
    )
  )
  return {
    conversationId: conversation.id,
    runId: task.id,
    userMessageId: userMessage.id,
    userMessageIds: [userMessage.id],
    assistantMessageId: assistantMessage.id,
  }
}

function extractionInput(user: User, turn: Turn) {
  return {
    userId: user.id,
    conversationId: turn.conversationId,
    runId: turn.runId,
    userMessageIds: turn.userMessageIds,
    assistantMessageId: turn.assistantMessageId,
  }
}

async function makeBurstTurn(user: User, userTexts: string[]): Promise<Turn> {
  const conversations = await app.container.make(ConversationService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const conversation = await conversations.getOrProvisionMain(user.id)
  const messages: Message[] = []
  for (const text of userTexts) {
    messages.push(
      await conversations.appendMessage(actor, {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: text,
      })
    )
  }
  const assistantMessage = await conversations.appendMessage(
    { userId: user.id, via: 'job' },
    {
      conversationId: conversation.id,
      role: 'assistant',
      inputType: 'text',
      content: 'Got it, both noted.',
    }
  )
  const runs = await app.container.make(RunRepository)
  const task = await db.transaction(async (trx) =>
    runs.createTask(
      {
        userId: user.id,
        conversationId: conversation.id,
        plan: { throughMessageId: messages[messages.length - 1].id },
      },
      trx
    )
  )
  return {
    conversationId: conversation.id,
    runId: task.id,
    userMessageId: messages[messages.length - 1].id,
    userMessageIds: messages.map((message) => message.id),
    assistantMessageId: assistantMessage.id,
  }
}

async function rawRows(
  sql: string,
  bindings: string[] = []
): Promise<Array<Record<string, unknown>>> {
  const result: unknown = await db.connection().rawQuery(sql, bindings)
  let rows: unknown = []
  if (Array.isArray(result)) {
    rows = result
  } else if (result && typeof result === 'object' && 'rows' in result) {
    rows = result.rows
  }
  return (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>
}

function candidatesJson(candidates: unknown[]): string {
  return JSON.stringify({ candidates })
}

test.group('Memory extraction + sensitive confirmation (K044)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('ordinary preference stated in chat is saved confirmed post-turn and recalled later', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-ordinary@test.local')
    gateway.replies.push(
      '```json\n' +
        candidatesJson([
          {
            type: 'preference',
            content: 'The user prefers mint tea in the morning',
            sensitive: false,
            explicit: false,
          },
        ]) +
        '\n```'
    )
    const turn = await makeTurn(user, {
      userText: 'I prefer mint tea in the morning',
      assistantText: 'Noted, mint tea in the morning.',
    })
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.equal(result.outcome, 'extracted')
    assert.lengthOf(result.saved, 1)
    assert.isNotNull(result.saved[0].confirmedAt)

    const recall = await app.container.make(MemoryRecallService)
    const hits = await recall.recall(
      user.id,
      'What does the user like to drink in the morning? mint tea'
    )
    assert.isTrue(hits.some((hit) => hit.id === result.saved[0].id))
  })

  test('sensitive diabetes statement is held pending (not recalled), asks in chat; confirm makes it recallable', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-diabetes@test.local', 'ar')
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      ])
    )
    const turn = await makeTurn(user, {
      userText: 'عندي سكر',
      assistantText: 'ألف سلامة عليك.',
    })
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.equal(result.outcome, 'extracted')
    assert.lengthOf(result.pending, 1)
    assert.isNull(result.pending[0].confirmedAt)
    assert.equal(result.pending[0].sensitive, true)

    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listSaved(user.id), 0)
    const recall = await app.container.make(MemoryRecallService)
    assert.lengthOf(await recall.recall(user.id, 'diabetes'), 0)

    // The ask card was appended in the origin conversation.
    const rows = await rawRows(
      "SELECT card FROM messages WHERE conversation_id = ? AND role = 'assistant' AND card->>'type' = 'memory_confirm'",
      [turn.conversationId]
    )
    assert.lengthOf(rows, 1)
    const card: unknown = rows[0].card
    assert.isTrue(typeof card === 'object' && card !== null && 'id' in card)
    if (typeof card === 'object' && card !== null && 'id' in card) {
      assert.equal(card.id, result.pending[0].id)
    }

    const confirmed = await memories.confirmPending(
      { userId: user.id, via: 'dashboard' },
      result.pending[0].id
    )
    assert.isNotNull(confirmed.confirmedAt)
    const hits = await recall.recall(user.id, 'diabetes condition')
    assert.isTrue(hits.some((hit) => hit.id === confirmed.id))
  })

  test('dismissing a pending sensitive save deletes the row for good', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-dismiss@test.local')
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user earns a high salary', sensitive: true, explicit: false },
      ])
    )
    const turn = await makeTurn(user, { userText: 'My salary is high' })
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))
    assert.lengthOf(result.pending, 1)

    const memories = await app.container.make(MemoryService)
    await memories.dismissPending({ userId: user.id, via: 'dashboard' }, result.pending[0].id)

    assert.lengthOf(await memories.listPending(user.id), 0)
    await assert.rejects(
      () => memories.getForUser(user.id, result.pending[0].id),
      MemoryNotFoundException
    )
  })

  test('chat-text affirmative confirms the earliest pending from this conversation and skips extraction', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-chattext@test.local', 'ar')
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      ])
    )
    const extraction = await app.container.make(MemoryExtractionService)
    const first = await makeTurn(user, { userText: 'عندي سكر', assistantText: 'ألف سلامة.' })
    const firstResult = await extraction.extractFromTurn(extractionInput(user, first))
    assert.lengthOf(firstResult.pending, 1)

    const callsBefore = gateway.generateInputs.length
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user likes chess', sensitive: false, explicit: false },
      ])
    )
    // Main conversations are one per user: this turn lands in the
    // same origin conversation the pending ask was appended to.
    const second = await makeTurn(user, {
      kind: 'main',
      userText: 'تمام',
      assistantText: 'تمام، حفظتها لك.',
    })
    assert.equal(second.conversationId, first.conversationId)
    const result = await extraction.extractFromTurn(extractionInput(user, second))

    assert.equal(result.outcome, 'confirmed_pending')
    assert.equal(
      gateway.generateInputs.length,
      callsBefore,
      'extraction skipped for the affirmation turn'
    )

    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listPending(user.id), 0)
    const saved = await memories.listSaved(user.id)
    assert.lengthOf(saved, 1)
    assert.equal(saved[0].content, 'The user has diabetes')
  })

  test('explicit remember instruction saves a sensitive item immediately without an ask', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-explicit@test.local', 'ar')
    // The model forgets the explicit flag; the deterministic imperative wins.
    gateway.replies.push(
      candidatesJson([
        {
          type: 'fact',
          content: 'The user is allergic to peanuts',
          sensitive: true,
          explicit: false,
        },
      ])
    )
    const turn = await makeTurn(user, {
      userText: 'افتكر إن عندي حساسية من الفول السوداني',
      assistantText: 'حفظتها.',
    })
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.lengthOf(result.saved, 1)
    assert.lengthOf(result.pending, 0)
    assert.isNotNull(result.saved[0].confirmedAt)
    const rows = await rawRows(
      "SELECT id FROM messages WHERE conversation_id = ? AND card->>'type' = 'memory_confirm'",
      [turn.conversationId]
    )
    assert.lengthOf(rows, 0)
  })

  test('auto-save off: ordinary dropped, explicit remember still saves, prior memories intact', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-autooff@test.local', 'ar')
    const memories = await app.container.make(MemoryService)
    const prior = await memories.create(
      { userId: user.id, via: 'dashboard' },
      { type: 'preference', content: 'The user likes quiet mornings', source: 'dashboard' }
    )

    const theme = await app.container.make(ThemeService)
    await theme.setAutoMemory({ userId: user.id, via: 'dashboard' }, false)

    const extraction = await app.container.make(MemoryExtractionService)
    const ordinary = await makeTurn(user, { userText: 'I love loud music' })
    const dropped = await extraction.extractFromTurn(extractionInput(user, ordinary))
    assert.equal(dropped.outcome, 'skipped_auto_save_off')
    assert.lengthOf(gateway.generateInputs, 0, 'no model call spent while auto-save is off')
    assert.lengthOf(await memories.listSaved(user.id), 1)

    gateway.replies.push(
      candidatesJson([
        {
          type: 'fact',
          content: 'The user is allergic to peanuts',
          sensitive: true,
          explicit: true,
        },
      ])
    )
    const explicitTurn = await makeTurn(user, {
      userText: 'افتكر إن عندي حساسية من الفول السوداني',
      assistantText: 'حفظتها.',
    })
    const savedExplicit = await extraction.extractFromTurn(extractionInput(user, explicitTurn))
    assert.lengthOf(savedExplicit.saved, 1)

    const saved = await memories.listSaved(user.id)
    assert.isTrue(
      saved.some((memory) => memory.id === prior.id),
      'prior memory intact'
    )
    assert.isTrue(saved.some((memory) => memory.content.includes('peanuts')))

    // The policy gate backstops direct (non-chat) candidates too.
    const policy = await app.container.make(MemorySavePolicy)
    const gated = await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      { type: 'fact', content: 'The user owns a bicycle', sensitive: false, explicit: false },
      { source: 'chat' }
    )
    assert.equal(gated.outcome, 'dropped_auto_save_off')
  })

  test('temporary conversation produces zero memories at the job handler', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-temporary@test.local')
    gateway.replies.push(
      candidatesJson([
        {
          type: 'preference',
          content: 'The user prefers mint tea',
          sensitive: false,
          explicit: false,
        },
      ])
    )
    const turn = await makeTurn(user, {
      kind: 'temporary',
      userText: 'I prefer mint tea',
    })

    await memoryExtractionJob.handle(extractionInput(user, turn), { version: 1 })

    assert.lengthOf(gateway.generateInputs, 0)
    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listSaved(user.id), 0)
    assert.lengthOf(await memories.listPending(user.id), 0)
  })

  test('credential-shaped candidate is dropped by the K041 scrub and never stored', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-credential@test.local')
    gateway.replies.push(
      candidatesJson([
        {
          type: 'fact',
          content: 'The user api_key=sk-abcd1234efgh5678 uses the service',
          sensitive: false,
          explicit: false,
        },
      ])
    )
    const turn = await makeTurn(user, { userText: 'Here is my key for reference' })
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.lengthOf(result.saved, 0)
    const rows = await rawRows('SELECT content FROM memories WHERE user_id = ?', [user.id])
    assert.lengthOf(rows, 0)
  })

  test('ordinary contradiction updates the old memory in place (MEM-06)', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-conflict-ordinary@test.local')
    const memories = await app.container.make(MemoryService)
    const seeded = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'preference',
        content: 'The user prefers mint tea every morning with breakfast at home',
        source: 'chat',
      }
    )

    const policy = await app.container.make(MemorySavePolicy)
    const result = await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      {
        type: 'preference',
        content: 'The user prefers mint tea every evening with dinner at home',
        sensitive: false,
        explicit: false,
      },
      { source: 'chat' }
    )

    assert.equal(result.outcome, 'updated')
    assert.equal(result.memory?.id, seeded.id)
    const after = await memories.getForUser(user.id, seeded.id)
    assert.include(after.content, 'evening')
    assert.notInclude(after.content, 'morning')
    const all = await rawRows('SELECT content FROM memories WHERE user_id = ?', [user.id])
    assert.lengthOf(all, 1)
  })

  test('important contradiction (appointment time change) is held pending, original intact (MEM-07)', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-conflict-important@test.local')
    const memories = await app.container.make(MemoryService)
    const seeded = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'commitment',
        content: 'The user has a dentist appointment on Tuesday afternoon at the city clinic',
        source: 'chat',
      }
    )

    const policy = await app.container.make(MemorySavePolicy)
    const result = await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      {
        type: 'commitment',
        content: 'The user has a dentist appointment on Tuesday evening at the city clinic',
        sensitive: false,
        explicit: false,
      },
      { source: 'chat' }
    )

    assert.equal(result.outcome, 'pending')
    const original = await memories.getForUser(user.id, seeded.id)
    assert.equal(original.content, seeded.content)
    const pending = await memories.listPending(user.id)
    assert.lengthOf(pending, 1)
    assert.include(pending[0].content, 'evening')
  })

  test('connector-sourced conflict with a chat memory is held pending, never silently applied (MEM-07)', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-connector@test.local')
    const memories = await app.container.make(MemoryService)
    const seeded = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'The user office is in the Nasr City district of Cairo',
        source: 'chat',
      }
    )

    const policy = await app.container.make(MemorySavePolicy)
    const conflict = await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      {
        type: 'fact',
        content: 'The user office is in the Maadi district of Cairo',
        sensitive: false,
        explicit: false,
      },
      { source: 'connector' }
    )
    assert.equal(conflict.outcome, 'pending')
    const original = await memories.getForUser(user.id, seeded.id)
    assert.equal(original.content, seeded.content)

    const fresh = await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      {
        type: 'fact',
        content: 'The user renewed a passport valid for ten years last spring',
        sensitive: false,
        explicit: false,
      },
      { source: 'connector' }
    )
    assert.equal(fresh.outcome, 'saved')
    assert.isNotNull(fresh.memory?.confirmedAt)
  })

  test('exact duplicate content (case/whitespace variants) dedupes to one row', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-dedupe@test.local')
    const policy = await app.container.make(MemorySavePolicy)
    const actor = { userId: user.id, via: 'job' as const }

    const first = await policy.saveCandidate(
      actor,
      { type: 'preference', content: 'The user likes mint tea', sensitive: false, explicit: false },
      { source: 'chat' }
    )
    const second = await policy.saveCandidate(
      actor,
      {
        type: 'preference',
        content: '  THE USER LIKES MINT TEA  ',
        sensitive: false,
        explicit: false,
      },
      { source: 'chat' }
    )

    assert.equal(first.outcome, 'saved')
    assert.equal(second.outcome, 'skipped_duplicate')
    const rows = await rawRows('SELECT id FROM memories WHERE user_id = ?', [user.id])
    assert.lengthOf(rows, 1)
  })

  test('malformed gateway output drops the extraction without crashing or saving', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-malformed@test.local')
    gateway.replies.push('this is not json {{{')
    const turn = await makeTurn(user, { userText: 'I prefer mint tea' })

    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.equal(result.outcome, 'dropped_malformed')
    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listSaved(user.id), 0)
  })

  test('redelivered job for the same run extracts once (processed-run marker)', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-idempotent@test.local')
    gateway.replies.push(
      candidatesJson([
        {
          type: 'preference',
          content: 'The user prefers mint tea',
          sensitive: false,
          explicit: false,
        },
      ])
    )
    const turn = await makeTurn(user, { userText: 'I prefer mint tea' })
    const extraction = await app.container.make(MemoryExtractionService)

    const first = await extraction.extractFromTurn(extractionInput(user, turn))
    const second = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.equal(first.outcome, 'extracted')
    assert.equal(second.outcome, 'skipped_processed')
    assert.lengthOf(gateway.generateInputs, 1)
  })

  test('pending activity params stay content-free (type/source/sensitive only)', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-activity@test.local')
    const policy = await app.container.make(MemorySavePolicy)
    await policy.saveCandidate(
      { userId: user.id, via: 'job' },
      { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      { source: 'chat' }
    )

    const rows = await rawRows(
      "SELECT params FROM activity_logs WHERE user_id = ? AND action = 'memory.pending_created'",
      [user.id]
    )
    assert.lengthOf(rows, 1)
    const params: unknown = rows[0].params
    assert.isTrue(typeof params === 'object' && params !== null)
    if (typeof params === 'object' && params !== null) {
      assert.deepEqual(Object.keys(params).sort(), ['sensitive', 'source', 'type'])
      assert.notInclude(JSON.stringify(params), 'diabetes')
    }
  })

  test('telegram memory_confirm callback confirms for the owner and ignores foreign ids', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const sender = new RecordingSender()
    app.container.swap(ChannelSender, () => sender)
    cleanup(() => app.container.restore(ChannelSender))

    const user = await createUser('extract-telegram@test.local')
    const other = await createUser('extract-telegram-other@test.local')
    const memories = await app.container.make(MemoryService)
    const pending = await memories.create(
      { userId: user.id, via: 'dashboard' },
      {
        type: 'fact',
        content: 'The user has diabetes',
        sensitive: true,
        source: 'chat',
        confirmed: false,
      }
    )
    assert.isNull(pending.confirmedAt)

    const identityRow = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: 'ext-telegram-1',
      displayName: null,
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    const conversations = await app.container.make(ConversationService)
    const conversation = await db.transaction((trx) =>
      conversations.getOrCreateChannelConversation(user.id, identityRow.id, trx)
    )

    const payload = (memoryId: string) => ({
      userId: user.id,
      conversationId: conversation.id,
      channel: 'telegram',
      externalUserId: identityRow.externalId,
      externalChatId: identityRow.externalId,
      externalMessageId: '77',
      kind: 'callback' as const,
      callbackData: `memory_confirm:yes:${memoryId}`,
      callbackId: 'cb-memory-1',
    })

    // Foreign memory id: answered "not available", nothing changes.
    const foreign = await (async () => {
      const otherPending = await memories.create(
        { userId: other.id, via: 'dashboard' },
        {
          type: 'fact',
          content: 'The other user has asthma',
          sensitive: true,
          source: 'chat',
          confirmed: false,
        }
      )
      return otherPending
    })()
    await telegramInboundJob.handle(payload(foreign.id), { version: 1 })
    assert.isTrue(
      sender.answers.some((answer) => answer.text === "That memory isn't available here."),
      'foreign press answered not-available'
    )
    const foreignAfter = await memories.getForUser(other.id, foreign.id)
    assert.isNull(foreignAfter.confirmedAt)

    // Owner press: confirmed + answered saved.
    await telegramInboundJob.handle(payload(pending.id), { version: 1 })
    const after = await memories.getForUser(user.id, pending.id)
    assert.isNotNull(after.confirmedAt)
    assert.isTrue(sender.answers.some((answer) => answer.text === 'Saved to memory.'))
  })

  test('R2: explicit patterns are anchored and question-safe', async ({ assert }) => {
    assert.isFalse(isExplicitRememberInstruction('هل تتذكر إن عندي سكر؟'))
    assert.isFalse(isExplicitRememberInstruction("I don't remember my doctor's name"))
    assert.isFalse(isExplicitRememberInstruction('كنت عايز أفتكر إن عندي اجتماع'))
    assert.isFalse(isExplicitRememberInstruction('Remember that I take insulin daily?'))
    assert.isFalse(isExplicitRememberInstruction('لا تفتكر إن عندي سكر'))
    assert.isTrue(isExplicitRememberInstruction('افتكر إن عندي حساسية'))
    assert.isTrue(isExplicitRememberInstruction('Remember that I take insulin daily'))
    assert.isTrue(isExplicitRememberInstruction('  خليك فاكر إني بحب الشاي  '))
  })

  test('R1: BullMQ jobId sanitizer drops colon ids BullMQ would reject, keeps valid ones', async ({
    assert,
  }) => {
    assert.isUndefined(sanitizeBullJobId('memory-extract:01a28dc7-0000-7000-8000-000000000000'))
    assert.isUndefined(sanitizeBullJobId('a:b'))
    assert.equal(sanitizeBullJobId('a:b:c'), 'a:b:c')
    assert.equal(
      sanitizeBullJobId('memory-extract-01a28dc7-0000-7000-8000-000000000000'),
      'memory-extract-01a28dc7-0000-7000-8000-000000000000'
    )
    assert.isUndefined(sanitizeBullJobId(undefined))
  })

  test('R10: sensitive parse fails safe; explicit stays strict-true-only', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-failsafe@test.local')
    const extraction = await app.container.make(MemoryExtractionService)

    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user has diabetes', sensitive: 'yes', explicit: false },
      ])
    )
    const first = await makeTurn(user, { userText: 'Something about my health' })
    const firstResult = await extraction.extractFromTurn(extractionInput(user, first))
    assert.lengthOf(firstResult.pending, 1, 'string "yes" sensitive reads as sensitive')

    gateway.replies.push(
      candidatesJson([
        {
          type: 'fact',
          content: 'The user takes insulin every day',
          sensitive: 1,
          explicit: 'yes',
        },
      ])
    )
    const second = await makeTurn(user, { userText: 'More health details' })
    const secondResult = await extraction.extractFromTurn(extractionInput(user, second))
    assert.lengthOf(secondResult.pending, 1, 'numeric 1 sensitive, loose explicit does not bypass')

    gateway.replies.push(
      candidatesJson([{ type: 'preference', content: 'The user likes mint tea' }])
    )
    const third = await makeTurn(user, { userText: 'I like mint tea' })
    const thirdResult = await extraction.extractFromTurn(extractionInput(user, third))
    assert.lengthOf(thirdResult.pending, 1, 'absent sensitive reads as sensitive (K045-aligned)')
    assert.lengthOf(thirdResult.saved, 0)
  })

  test('R5: stale ask is not chat-text confirmed after the topic moved on', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-adjacency@test.local', 'ar')
    const extraction = await app.container.make(MemoryExtractionService)
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      ])
    )
    const first = await makeTurn(user, { userText: 'عندي سكر', assistantText: 'ألف سلامة.' })
    const firstResult = await extraction.extractFromTurn(extractionInput(user, first))
    assert.lengthOf(firstResult.pending, 1)

    // The user moves on: another exchange happens after the ask.
    gateway.replies.push('{"candidates":[]}')
    const other = await makeTurn(user, {
      userText: 'احكيلي نكتة',
      assistantText: 'مرة واحد راح للدكتور…',
    })
    await extraction.extractFromTurn(extractionInput(user, other))

    // A later تمام no longer answers the ask adjacently.
    gateway.replies.push('{"candidates":[]}')
    const late = await makeTurn(user, { userText: 'تمام', assistantText: 'تمام.' })
    const lateResult = await extraction.extractFromTurn(extractionInput(user, late))
    assert.notEqual(lateResult.outcome, 'confirmed_pending')

    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listPending(user.id), 1, 'stale ask stays pending')
    assert.lengthOf(await memories.listSaved(user.id), 0)
  })

  test('R6: a run that already lost its claim does not apply the chat-text decision', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-claim-first@test.local', 'ar')
    const extraction = await app.container.make(MemoryExtractionService)
    gateway.replies.push(
      candidatesJson([
        { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      ])
    )
    const first = await makeTurn(user, { userText: 'عندي سكر', assistantText: 'ألف سلامة.' })
    await extraction.extractFromTurn(extractionInput(user, first))

    const second = await makeTurn(user, { userText: 'تمام', assistantText: 'تمام.' })
    // Simulate a first delivery that already processed this run.
    const conversations = await app.container.make(ConversationService)
    const stepId = await conversations.claimMemoryExtractionRun(user.id, second.runId)
    assert.isNotNull(stepId)
    await conversations.markMemoryExtractionProcessed(user.id, stepId as string, {
      status: 'processed',
      outcome: 'extracted',
    })

    const result = await extraction.extractFromTurn(extractionInput(user, second))
    assert.equal(result.outcome, 'skipped_processed')
    const memories = await app.container.make(MemoryService)
    assert.lengthOf(await memories.listPending(user.id), 1, 'losing delivery must not confirm')
  })

  test('R7: burst turn extracts from both merged user messages', async ({ assert, cleanup }) => {
    const gateway = await setupGateway(cleanup)
    const user = await createUser('extract-burst@test.local')
    gateway.replies.push(
      candidatesJson([
        {
          type: 'preference',
          content: 'The user prefers mint tea in the morning',
          sensitive: false,
          explicit: false,
        },
        { type: 'fact', content: 'The user lives in Cairo', sensitive: false, explicit: false },
      ])
    )
    const turn = await makeBurstTurn(user, [
      'I prefer mint tea in the morning',
      'Also I live in Cairo',
    ])
    const extraction = await app.container.make(MemoryExtractionService)
    const result = await extraction.extractFromTurn(extractionInput(user, turn))

    assert.lengthOf(result.saved, 2)
    const payload = JSON.stringify(gateway.generateInputs[0].messages)
    assert.include(payload, 'I prefer mint tea in the morning')
    assert.include(payload, 'Also I live in Cairo')
  })

  test('R8: explicit duplicate of a pending row confirms it; duplicate of confirmed skips', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-dup-explicit@test.local')
    const policy = await app.container.make(MemorySavePolicy)
    const actor = { userId: user.id, via: 'job' as const }

    const pending = await policy.saveCandidate(
      actor,
      { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      { source: 'chat' }
    )
    assert.equal(pending.outcome, 'pending')

    const again = await policy.saveCandidate(
      actor,
      { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: true },
      { source: 'chat' }
    )
    assert.equal(again.outcome, 'confirmed_pending_duplicate')
    assert.isNotNull(again.memory?.confirmedAt)

    const third = await policy.saveCandidate(
      actor,
      { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: true },
      { source: 'chat' }
    )
    assert.equal(third.outcome, 'skipped_duplicate')

    const rows = await rawRows('SELECT id FROM memories WHERE user_id = ?', [user.id])
    assert.lengthOf(rows, 1)
  })

  test('R3+R4: extraction writes are automatic; confirm/dismiss user; concurrent presses write one activity', async ({
    assert,
    cleanup,
  }) => {
    await setupGateway(cleanup)
    const user = await createUser('extract-atomic@test.local')
    const policy = await app.container.make(MemorySavePolicy)
    const memories = await app.container.make(MemoryService)
    const actor = { userId: user.id, via: 'job' as const }

    const created = await policy.saveCandidate(
      actor,
      { type: 'fact', content: 'The user has diabetes', sensitive: true, explicit: false },
      { source: 'chat' }
    )
    assert.equal(created.outcome, 'pending')
    const pendingRows = await rawRows(
      "SELECT decision_source FROM activity_logs WHERE user_id = ? AND action = 'memory.pending_created'",
      [user.id]
    )
    assert.equal(pendingRows[0].decision_source, 'automatic')

    const createdId = created.memory?.id
    assert.isString(createdId)
    // Concurrent confirm + confirm: exactly one activity entry.
    await Promise.all([
      memories.confirmPending(actor, createdId as string),
      memories.confirmPending(actor, createdId as string),
    ])
    const confirmedRows = await rawRows(
      "SELECT decision_source FROM activity_logs WHERE user_id = ? AND action = 'memory.confirmed'",
      [user.id]
    )
    assert.lengthOf(confirmedRows, 1)
    assert.equal(confirmedRows[0].decision_source, 'user')

    // Concurrent confirm + dismiss on a fresh pending: exactly one wins.
    const racing = await policy.saveCandidate(
      actor,
      { type: 'fact', content: 'The user earns a high salary', sensitive: true, explicit: false },
      { source: 'chat' }
    )
    assert.equal(racing.outcome, 'pending')
    const raceId = racing.memory?.id as string
    assert.isString(raceId)
    const settled = await Promise.allSettled([
      memories.confirmPending(actor, raceId),
      memories.dismissPending(actor, raceId),
    ])
    const activities = await rawRows(
      "SELECT action FROM activity_logs WHERE user_id = ? AND action IN ('memory.confirmed','memory.dismissed') AND occurred_at >= now() - interval '1 minute'",
      [user.id]
    )
    void settled
    const confirmedCount = activities.filter((row) => row.action === 'memory.confirmed').length
    const dismissedCount = activities.filter((row) => row.action === 'memory.dismissed').length
    assert.equal(confirmedCount + dismissedCount, 2, 'one winner per row, one activity each')
    const rows = await rawRows('SELECT confirmed_at FROM memories WHERE id = ?', [raceId])
    if (rows.length === 1) {
      assert.isNotNull(rows[0].confirmed_at, 'surviving row must be the confirmed one')
    } else {
      assert.lengthOf(rows, 0, 'dismissed row is gone')
    }
  })
})
