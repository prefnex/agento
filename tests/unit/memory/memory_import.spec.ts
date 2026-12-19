import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import User from '#models/user'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import AiGateway from '#contracts/ai_gateway'
import MemoryImportService from '#services/memory/memory_import_service'
import MemoryImportNotFoundException from '#exceptions/memory/memory_import_not_found_exception'
import MemoryImportClassificationException from '#exceptions/memory/memory_import_classification_exception'
import MemoryImportTooLargeException from '#exceptions/memory/memory_import_too_large_exception'
import MemoryImportEmptySelectionException from '#exceptions/memory/memory_import_empty_selection_exception'
import type { Actor } from '#services/actor'
import { FakeImportGateway } from './fake_import_gateway.ts'

const SENTINEL = 'SENTINEL-PASTE-ONLY-9f3k2'

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function setupGateway(cleanup: Cleanup): Promise<FakeImportGateway> {
  const provider = await AiProvider.create({
    name: 'Import Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-import-model',
    capabilities: ['chat', 'embedding'],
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
  const gateway = new FakeImportGateway()
  gateway.modelId = model.id
  gateway.providerId = provider.id
  app.container.swap(AiGateway, () => gateway)
  cleanup(() => app.container.restore(AiGateway))
  return gateway
}

function classificationJson(extraSensitive = true): string {
  const candidates = [
    { type: 'preference', content: 'Likes tea without sugar', sensitive: false },
    { type: 'fact', content: 'Lives in Cairo', sensitive: false },
    { type: 'commitment', content: 'Dentist appointment on Friday', sensitive: false },
    { type: 'person', content: 'Brother is named Omar', sensitive: false },
    { type: 'fact', content: 'Blood pressure is high', sensitive: true },
  ]
  return JSON.stringify(extraSensitive ? candidates : candidates.slice(0, 4))
}

async function tableText(table: string, columns: string[]): Promise<string> {
  const rows = (await db.from(table).select(columns)) as unknown as Array<Record<string, unknown>>
  return JSON.stringify(rows)
}

test.group('Memory import (K045)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('paste classifies into typed candidates with sensitive flags; raw sentinel stored nowhere', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-classify@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    const created = await service.createFromPaste(
      actorFor(user),
      `Here is what I know about you. ${SENTINEL} You like tea.`,
      'en'
    )

    assert.equal(created.status, 'review')
    assert.lengthOf(created.candidates, 5)
    assert.deepEqual(
      created.candidates.map((c) => c.type),
      ['preference', 'fact', 'commitment', 'person', 'fact']
    )
    assert.isTrue(created.candidates[4].sensitive)
    assert.isFalse(created.candidates[0].sensitive)
    // The classifier saw the scrubbed paste in-memory...
    assert.include(JSON.stringify(gateway.generateInputs), SENTINEL)
    // ...but the sentinel is in NO persisted table after creation.
    assert.notInclude(await tableText('memory_imports', ['candidates', 'status']), SENTINEL)
    assert.notInclude(await tableText('memories', ['content']), SENTINEL)
    assert.notInclude(await tableText('activity_logs', ['params', 'action']), SENTINEL)
  })

  test('selecting 5 items saves exactly those 5 as source=import confirmed; unselected nowhere', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-select5@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), `paste ${SENTINEL}`, 'en')

    const saved = await service.saveSelected(actorFor(user), created.id, [0, 1, 2, 3, 4])

    assert.equal(saved.savedCount, 5)
    assert.equal(saved.status, 'saved')
    assert.lengthOf(saved.candidates, 0)
    const memories = await db.from('memories').where('user_id', user.id).select('*')
    assert.lengthOf(memories, 5)
    for (const memory of memories as Array<Record<string, unknown>>) {
      assert.equal(memory.source, 'import')
      assert.isNotNull(memory.confirmed_at)
    }
    // Sensitive selected item saved confirmed (selection = consent).
    const sensitive = (memories as Array<Record<string, unknown>>).find(
      (m) => m.content === 'Blood pressure is high'
    )
    assert.exists(sensitive)
    assert.isTrue(sensitive!.sensitive)
    assert.isNotNull(sensitive!.confirmed_at)
    // Sentinel still nowhere, and the candidates payload was wiped.
    assert.notInclude(
      await tableText('memory_imports', ['candidates', 'status', 'saved_count']),
      SENTINEL
    )
    assert.notInclude(await tableText('activity_logs', ['params', 'action']), SENTINEL)
    const importRow = await db.from('memory_imports').where('id', created.id).first()
    assert.deepEqual(importRow.candidates, [])
    assert.equal(importRow.saved_count, 5)
    // K045-R4 (Q1): per-memory audit rows exist — one memory.created
    // per saved item ({type, source} params only), through the shared
    // MemoryService.createInTransaction inner path.
    const createdRows = (await db
      .from('activity_logs')
      .where('user_id', user.id)
      .where('action', 'memory.created')
      .select('params')) as Array<{ params: Record<string, unknown> }>
    assert.lengthOf(createdRows, 5)
    for (const row of createdRows) {
      const params = typeof row.params === 'string' ? JSON.parse(row.params) : row.params
      assert.equal(params.source, 'import')
      assert.isString(params.type)
      assert.notInclude(JSON.stringify(params), 'Blood pressure')
      assert.notInclude(JSON.stringify(params), SENTINEL)
    }
    const aggregate = await db
      .from('activity_logs')
      .where('user_id', user.id)
      .where('action', 'memory_import.saved')
      .select('params')
    assert.lengthOf(aggregate as unknown[], 1)
  })

  test('R1: sensitive parsing fails safe — anything but literal false is sensitive (and never pre-selected)', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = JSON.stringify([
      { type: 'fact', content: 'variant string true', sensitive: 'true' },
      { type: 'fact', content: 'variant yes', sensitive: 'yes' },
      { type: 'fact', content: 'variant one', sensitive: 1 },
      { type: 'fact', content: 'variant null', sensitive: null },
      { type: 'fact', content: 'variant string false', sensitive: 'false' },
      { type: 'fact', content: 'literal false', sensitive: false },
      { type: 'fact', content: 'absent field' },
    ])
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-r1@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    assert.deepEqual(
      created.candidates.map((c) => c.sensitive),
      [true, true, true, true, true, false, true]
    )
    // Pre-selection consequence: the review page pre-checks exactly
    // the non-sensitive candidates — only the literal-false one.
    assert.deepEqual(
      created.candidates.filter((c) => !c.sensitive).map((c) => c.index),
      [5]
    )
  })

  test('R7a: mixed valid+invalid classifier output — invalid dropped, valid survive; oversize dropped not sliced (Q2)', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = JSON.stringify([
      { type: 'fact', content: 'Valid ordinary fact', sensitive: false },
      { type: 'bogus-type', content: 'Bad type entry', sensitive: false },
      { type: 'fact', content: '   ', sensitive: false },
      { type: 'fact', content: 'x'.repeat(2001), sensitive: false },
      'a bare string entry',
      null,
      { type: 'person', content: 'Valid person entry', sensitive: false },
    ])
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-r7a@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    assert.deepEqual(
      created.candidates.map((c) => c.content),
      ['Valid ordinary fact', 'Valid person entry']
    )
    // Oversize content was dropped whole — no 2000-char sliced remnant.
    assert.notInclude(await tableText('memory_imports', ['candidates']), 'xxxx')
  })

  test('R7b: expires_at − created_at ≈ 24h on the DB clock (K045-R2)', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-r7b@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    const result: unknown = await db
      .connection()
      .rawQuery(
        'SELECT extract(epoch from (expires_at - created_at)) AS secs FROM memory_imports WHERE id = ?',
        [created.id]
      )
    const rows: Array<Record<string, unknown>> = Array.isArray(result)
      ? result
      : ((result as { rows?: Array<Record<string, unknown>> }).rows ?? [])
    const secs = Number(rows[0]?.secs)
    assert.isTrue(Math.abs(secs - 24 * 60 * 60) <= 300, `expected ~86400s TTL, got ${secs}`)
  })

  test('R6: concurrent double-submit has exactly one winner — one memory set, no duplicates', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-r6@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    const outcomes = await Promise.allSettled([
      service.saveSelected(actorFor(user), created.id, [0, 3]),
      service.saveSelected(actorFor(user), created.id, [0, 3]),
    ])

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled')
    const rejected = outcomes.filter((o) => o.status === 'rejected')
    assert.lengthOf(fulfilled, 1)
    assert.lengthOf(rejected, 1)
    assert.instanceOf((rejected[0] as PromiseRejectedResult).reason, MemoryImportNotFoundException)
    assert.equal(
      (fulfilled[0] as PromiseFulfilledResult<{ savedCount: number }>).value.savedCount,
      2
    )
    const memories = (await db
      .from('memories')
      .where('user_id', user.id)
      .select('content')) as Array<{ content: string }>
    assert.deepEqual(memories.map((m) => m.content).sort(), [
      'Brother is named Omar',
      'Likes tea without sugar',
    ])
    const importRow = await db.from('memory_imports').where('id', created.id).first()
    assert.equal(importRow.status, 'saved')
    assert.equal(importRow.saved_count, 2)
  })

  test('R7c: sentinel absent from captured log records during paste+classify+save+sweep', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-r7c@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    // The K036 precedent: patch the real app logger's level methods in
    // place and record every call's arguments, then restore them.
    const appLogger = logger.use('app') as unknown as Record<string, (...args: unknown[]) => void>
    const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const
    const captured: string[] = []
    const originals = new Map<string, (...args: unknown[]) => void>()
    for (const level of levels) {
      const original = appLogger[level].bind(appLogger) as (...args: unknown[]) => void
      originals.set(level, original)
      appLogger[level] = (...args: unknown[]) => {
        captured.push(
          args
            .map((arg) => {
              try {
                return typeof arg === 'string' ? arg : (JSON.stringify(arg) ?? String(arg))
              } catch {
                return String(arg)
              }
            })
            .join(' ')
        )
      }
    }
    try {
      const created = await service.createFromPaste(
        actorFor(user),
        `paste with ${SENTINEL} inside`,
        'en'
      )
      await service.saveSelected(actorFor(user), created.id, [0, 4])
      // Force one expired row so the sweeper's info line proves the
      // capture pipeline is live inside the window.
      const second = await service.createFromPaste(actorFor(user), 'another paste', 'en')
      await db
        .from('memory_imports')
        .where('id', second.id)
        .update({ expires_at: DateTime.now().minus({ hours: 1 }).toISO() })
      await service.sweepExpiredImports()
    } finally {
      for (const level of levels) {
        appLogger[level] = originals.get(level) as (...args: unknown[]) => void
      }
    }

    assert.isTrue(captured.length > 0, 'expected at least the sweeper log line to be captured')
    assert.notInclude(captured.join('\n'), SENTINEL)
  })

  test('unselected items are not saved; sensitive saves only when explicitly selected', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-subset@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    // Select only 2 ordinary items; the sensitive one (index 4) excluded.
    await service.saveSelected(actorFor(user), created.id, [0, 3])

    const contents = (
      (await db.from('memories').where('user_id', user.id).select('content')) as Array<{
        content: string
      }>
    ).map((m) => m.content)
    assert.deepEqual(contents.sort(), ['Brother is named Omar', 'Likes tea without sugar'])
    assert.notInclude(await tableText('memory_imports', ['candidates']), 'Blood pressure')
    assert.notInclude(await tableText('activity_logs', ['params']), 'Blood pressure')
  })

  test('saving an expired import fails as not-found and sweeper deletes the row', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-expiry@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    await db
      .from('memory_imports')
      .where('id', created.id)
      .update({ expires_at: DateTime.now().minus({ hours: 1 }).toISO() })

    await assert.rejects(
      () => service.saveSelected(actorFor(user), created.id, [0]),
      MemoryImportNotFoundException
    )
    await assert.rejects(
      () => service.getForReview(user.id, created.id),
      MemoryImportNotFoundException
    )

    const swept = await service.sweepExpiredImports()
    assert.isAtLeast(swept, 1)
    const row = await db.from('memory_imports').where('id', created.id).first()
    assert.isTrue(!row)
    const memories = await db.from('memories').where('user_id', user.id).select('id')
    assert.lengthOf(memories, 0)
  })

  test('cancel wipes candidates and saves nothing', async ({ assert, cleanup }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-cancel@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    await service.cancel(actorFor(user), created.id)

    const row = await db.from('memory_imports').where('id', created.id).first()
    assert.equal(row.status, 'cancelled')
    assert.deepEqual(row.candidates, [])
    const memories = await db.from('memories').where('user_id', user.id).select('id')
    assert.lengthOf(memories, 0)
  })

  test('foreign import id reads as not-found for review, save, and cancel', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const owner = await User.create({
      fullName: 'Owner',
      email: 'import-owner@example.com',
      password: 'secret-password',
    })
    const stranger = await User.create({
      fullName: 'Stranger',
      email: 'import-stranger@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(owner), 'paste', 'en')

    await assert.rejects(
      () => service.getForReview(stranger.id, created.id),
      MemoryImportNotFoundException
    )
    await assert.rejects(
      () => service.saveSelected(actorFor(stranger), created.id, [0]),
      MemoryImportNotFoundException
    )
    await assert.rejects(
      () => service.cancel(actorFor(stranger), created.id),
      MemoryImportNotFoundException
    )
  })

  test('oversize paste is rejected before classification and persists nothing', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-oversize@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    assert.equal(await service.maxPasteChars(), 20000)
    await assert.rejects(
      () => service.createFromPaste(actorFor(user), 'x'.repeat(20001), 'en'),
      MemoryImportTooLargeException
    )
    assert.lengthOf(gateway.generateInputs, 0)
    const rows = await db.from('memory_imports').where('user_id', user.id).select('id')
    assert.lengthOf(rows, 0)
  })

  test('malformed gateway output fails cleanly and persists no row', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-malformed@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)

    gateway.classificationText = 'I am sorry, I cannot do that.'
    await assert.rejects(
      () => service.createFromPaste(actorFor(user), 'paste', 'en'),
      MemoryImportClassificationException
    )

    gateway.classificationText = '[]'
    await assert.rejects(
      () => service.createFromPaste(actorFor(user), 'paste', 'en'),
      MemoryImportClassificationException
    )

    gateway.classificationText = JSON.stringify([{ type: 'bogus', content: 'x', sensitive: false }])
    await assert.rejects(
      () => service.createFromPaste(actorFor(user), 'paste', 'en'),
      MemoryImportClassificationException
    )

    const rows = await db.from('memory_imports').where('user_id', user.id).select('id')
    assert.lengthOf(rows, 0)
  })

  test('N3: empty effective selection is rejected before the claim — import stays in review with candidates intact', async ({
    assert,
    cleanup,
  }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-n3@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')

    await assert.rejects(
      () => service.saveSelected(actorFor(user), created.id, []),
      MemoryImportEmptySelectionException
    )
    await assert.rejects(
      () => service.saveSelected(actorFor(user), created.id, [99, 100]),
      MemoryImportEmptySelectionException
    )

    // Untouched: still in review, candidates intact, nothing saved,
    // and a real save afterwards still works.
    const row = await db.from('memory_imports').where('id', created.id).first()
    assert.equal(row.status, 'review')
    assert.equal(row.saved_count, 0)
    assert.lengthOf(row.candidates, 5)
    const review = await service.getForReview(user.id, created.id)
    assert.lengthOf(review.candidates, 5)
    const memories = await db.from('memories').where('user_id', user.id).select('id')
    assert.lengthOf(memories, 0)

    const saved = await service.saveSelected(actorFor(user), created.id, [0])
    assert.equal(saved.savedCount, 1)
  })

  test('already-saved import cannot be saved or cancelled again', async ({ assert, cleanup }) => {
    const gateway = await setupGateway(cleanup)
    gateway.classificationText = classificationJson()
    const user = await User.create({
      fullName: 'Import Tester',
      email: 'import-twice@example.com',
      password: 'secret-password',
    })
    const service = await app.container.make(MemoryImportService)
    const created = await service.createFromPaste(actorFor(user), 'paste', 'en')
    await service.saveSelected(actorFor(user), created.id, [0])

    await assert.rejects(
      () => service.saveSelected(actorFor(user), created.id, [1]),
      MemoryImportNotFoundException
    )
    await assert.rejects(
      () => service.cancel(actorFor(user), created.id),
      MemoryImportNotFoundException
    )
    const memories = await db.from('memories').where('user_id', user.id).select('id')
    assert.lengthOf(memories, 1)
  })
})
