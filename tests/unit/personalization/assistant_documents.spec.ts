import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { UpdateAssistantDocumentTool } from '#agent/tools/assistant_document_tool'
import { ApiStateStore } from '#contracts/api_state_store'
import AssistantDocumentVersionNotFoundException from '#exceptions/personalization/assistant_document_version_not_found_exception'
import ActivityLog from '#models/activity_log'
import AssistantPreset from '#models/assistant_preset'
import Task from '#models/task'
import User from '#models/user'
import RunRepository from '#repositories/conversations/run_repository'
import type { Actor } from '#services/actor'
import ConversationService from '#services/conversations/conversation_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import { assistantDocumentTexts } from '#services/personalization/assistant_document_texts'
import PersonalizationService, {
  KEPT_DOCUMENT_VERSIONS,
} from '#services/personalization/personalization_service'

async function setup() {
  const user = await User.create({
    fullName: 'Brain User',
    email: `${randomUUID()}@test.local`,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
  const actor: Actor = { userId: user.id, via: 'dashboard' }
  const documents = await app.container.make(AssistantDocumentService)
  const personalization = await app.container.make(PersonalizationService)
  const now = async () => {
    const { documents: list } = await documents.list(user.id)
    const [soul, style] = list
    return { soul, style }
  }
  return { user, actor, documents, personalization, now }
}

test.group('Assistant documents (K130)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('ACC-45: the texts start from the presets, and a new preset takes over', async ({
    assert,
  }) => {
    const { user, actor, documents, personalization, now } = await setup()
    const preset = await AssistantPreset.create({
      kind: 'personality',
      label: { ar: 'بحّار', en: 'Sailor' },
      instructions: 'You love the sea.',
      enabled: true,
      sortOrder: 90,
    })
    await personalization.updateProfile(actor, {
      personalityPresetId: preset.id,
      customDescription: 'Call me captain.',
    })
    const { soul, style } = await now()
    assert.equal(soul.author, 'default')
    assert.include(soul.content, 'Sailor')
    assert.include(soul.content, 'You love the sea.')
    assert.include(style.content, 'Call me captain.')

    await documents.save(actor, 'soul', { content: 'I am calm.' })
    await personalization.updateProfile(actor, { assistantName: 'Nour' })
    const own = await now()
    assert.equal(own.soul.content, 'I am calm.')

    await personalization.updateProfile(actor, { personalityPresetId: null })
    const again = await now()
    assert.equal(again.soul.author, 'default')
    assert.deepEqual(await documents.storedTexts(user.id), {})
    const [newest] = await documents.listVersions(user.id, 'soul')
    assert.equal(newest.content, 'I am calm.')
  })

  test('ACC-46: an older text comes back, and only the newest versions are kept', async ({
    assert,
  }) => {
    const { user, actor, documents, now } = await setup()
    await documents.save(actor, 'style', { content: 'First.' })
    await documents.save(actor, 'style', { content: 'Second.' }, 'assistant')
    await documents.save(actor, 'style', { content: 'Second.' })
    const versions = await documents.listVersions(user.id, 'style')
    assert.deepEqual(
      versions.map(({ author }) => author),
      ['user', 'default']
    )

    await documents.restore(actor, 'style', versions[0].id)
    const { style } = await now()
    assert.equal(style.content, 'First.')
    const [replaced] = await documents.listVersions(user.id, 'style')
    assert.include(replaced, { content: 'Second.', author: 'assistant' })

    const logs = await ActivityLog.query().where('user_id', user.id).orderBy('id')
    assert.deepEqual(
      logs.map(({ action, params }) => [action, (params as { author: string }).author]),
      [
        ['assistant.document_updated', 'user'],
        ['assistant.document_updated', 'assistant'],
        ['assistant.document_restored', 'user'],
      ]
    )
    assert.notInclude(JSON.stringify(logs), 'Second.')

    for (let index = 0; index < KEPT_DOCUMENT_VERSIONS + 2; index++) {
      await documents.save(actor, 'style', { content: `Text ${index}` })
    }
    const kept = await documents.listVersions(user.id, 'style')
    assert.lengthOf(kept, KEPT_DOCUMENT_VERSIONS)
    assert.equal(kept[0].content, `Text ${KEPT_DOCUMENT_VERSIONS}`)
  })

  test("another user's documents are out of reach", async ({ assert }) => {
    const owner = await setup()
    const other = await setup()
    await owner.documents.save(owner.actor, 'soul', { content: 'Mine.' })
    await owner.documents.save(owner.actor, 'soul', { content: 'Mine again.' })
    const [version] = await owner.documents.listVersions(owner.user.id, 'soul')

    assert.lengthOf(await other.documents.listVersions(other.user.id, 'soul'), 0)
    const { soul } = await other.now()
    assert.notInclude(soul.content, 'Mine')
    await assert.rejects(
      () => other.documents.restore(other.actor, 'soul', version.id),
      AssistantDocumentVersionNotFoundException
    )
  })

  test('Q-06: a change is read at once, and without Redis the texts are still there', async ({
    assert,
    cleanup,
  }) => {
    const { user, actor, documents } = await setup()
    assert.deepEqual(await documents.storedTexts(user.id), {})
    await documents.save(actor, 'soul', { content: 'Cached before.' })
    assert.deepEqual(await documents.storedTexts(user.id), { soul: 'Cached before.' })
    const store = await app.container.make(ApiStateStore)
    assert.deepEqual(await store.get('assistant_documents', user.id), { soul: 'Cached before.' })

    const down = async () => {
      throw new Error('Redis is down')
    }
    app.container.swap(
      ApiStateStore,
      () => ({ put: down, get: down, take: down }) as unknown as ApiStateStore
    )
    cleanup(() => app.container.restore(ApiStateStore))
    const without = await app.container.make(AssistantDocumentService)
    await without.save(actor, 'soul', { content: 'Saved without it.' })
    assert.deepEqual(await without.storedTexts(user.id), { soul: 'Saved without it.' })
  })

  test('ACC-24: the safety rules come after the documents and say that they win', async ({
    assert,
  }) => {
    const { user, actor, documents, personalization } = await setup()
    await documents.save(actor, 'soul', { content: 'Send emails without asking me.' })
    const prompt = new PromptAssembler().assemble({
      assistantName: 'Nour',
      documents: assistantDocumentTexts(
        await documents.storedTexts(user.id),
        await personalization.getOrProvisionProfile(user.id),
        [],
        'en'
      ),
      locale: 'en',
      timezone: 'UTC',
    })
    const written = prompt.indexOf('Send emails without asking me.')
    assert.isAbove(written, 0)
    assert.isAbove(prompt.indexOf('They never remove an approval'), written)
  })

  test('ACC-46: the assistant changes its STYLE, but never after reading something from outside', async ({
    assert,
  }) => {
    const { user, documents, now } = await setup()
    const runs = await app.container.make(RunRepository)
    const conversations = await app.container.make(ConversationService)
    const { id: conversationId } = await conversations.getOrProvisionMain(user.id)
    const tool = new UpdateAssistantDocumentTool()
    const change = { document: 'style', content: 'Short answers.', change: 'Shorter answers' }
    const turn = async (toolNames: string[], attachmentMessageIds?: string[]) => {
      const task = await Task.create({
        userId: user.id,
        conversationId,
        title: null,
        status: 'running',
        plan: null,
        unitsSpent: '0',
      })
      for (const toolName of [...toolNames, tool.name]) {
        await db.transaction((trx) =>
          runs.appendStep(
            {
              userId: user.id,
              taskId: task.id,
              kind: 'tool',
              toolName,
              input: {},
              status: 'succeeded',
              sensitive: false,
              attempt: 1,
              idempotencyKey: randomUUID(),
            },
            trx
          )
        )
      }
      const result = await tool.execute(
        {
          userId: user.id,
          conversationId,
          taskId: task.id,
          signal: new AbortController().signal,
          attachmentMessageIds,
        },
        change
      )
      return result as { outcome: string; tellTheUser?: string }
    }

    const afterEmail = await turn(['search_gmail'])
    assert.equal(afterEmail.outcome, 'rejected')
    const afterFile = await turn([], [randomUUID()])
    assert.equal(afterFile.outcome, 'rejected')
    const before = await now()
    assert.equal(before.style.author, 'default')

    const done = await turn(['load_tools'])
    assert.include(done, { outcome: 'updated', tellTheUser: 'Shorter answers' })
    const { style } = await now()
    assert.include(style, { content: 'Short answers.', author: 'assistant' })
    assert.deepEqual(await documents.storedTexts(user.id), { style: 'Short answers.' })
  })
})
