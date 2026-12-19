import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import MemoryService from '#services/memory/memory_service'
import MemoryImportService from '#services/memory/memory_import_service'
import ThemeService from '#services/appearance/theme_service'
import { pageMessages } from '#services/i18n/page_messages'
import MemoryTransformer from '#transformers/memory/memory_transformer'
import MemoryImportTransformer from '#transformers/memory/memory_import_transformer'
import {
  createMemoryImportPasteValidator,
  memoryImportSelectValidator,
  memoryIndexQueryValidator,
  updateAutoMemoryValidator,
  updateMemoryValidator,
} from '#validators/memory/memory_validators'

/**
 * Memory dashboard (K043, MEM-05/PRV-02): the owner's confirmed memories
 * grouped by the four MEM-03 types, with the auto-save switch on top.
 * Reads and writes are owner-scoped through the memory service — foreign
 * ids 404 (existence hiding). The switch flips the one
 * `user_preferences.auto_memory` preference through the appearance-owned
 * preferences service; the settings privacy section (K047) shares it.
 */
@inject()
export default class MemoryController {
  constructor(
    private memories: MemoryService,
    private theme: ThemeService,
    private imports: MemoryImportService
  ) {}

  async index({ auth, bouncer, i18n, inertia, request }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const query = await request.validateUsing(memoryIndexQueryValidator, {
      data: request.qs(),
    })
    const memories = await this.memories.listSaved(user.id, {
      type: query.type ?? null,
      search: query.q ?? null,
    })
    const pendingMemories = await this.memories.listPending(user.id)
    // K046-R3: derived siblings server-side (pending + every tab),
    // so the forget dialog lists the true FGT-05 set.
    const derivedByMemoryId = await this.memories.derivedSiblingsByMemoryId(user.id)
    const autoMemory = await this.theme.isAutoMemoryEnabled(user.id)
    return inertia.render('memory/index', {
      memories: memories.map((memory) => new MemoryTransformer(memory).toObject()),
      pendingMemories: pendingMemories.map((memory) => new MemoryTransformer(memory).toObject()),
      autoMemory,
      selectedType: query.type ?? null,
      search: query.q ?? null,
      derivedByMemoryId,
      // K046: the topic-forget row + derived list read `privacy.*` keys.
      ...{
        pageMessages: {
          ...pageMessages(i18n, 'memory').pageMessages,
          ...pageMessages(i18n, 'privacy').pageMessages,
        },
      },
    })
  }

  /** K044: confirm a pending sensitive save (owner-scoped; foreign 404). */
  async confirmPending({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.memories.confirmPending({ userId: user.id, via: 'dashboard' }, params.id)
    return response.redirect().back()
  }

  /** K044: dismiss (delete) a pending sensitive save (owner-scoped). */
  async dismissPending({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.memories.dismissPending({ userId: user.id, via: 'dashboard' }, params.id)
    return response.redirect().back()
  }

  async update({ auth, bouncer, params, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateMemoryValidator)
    await this.memories.updateContent(
      { userId: user.id, via: 'dashboard' },
      params.id,
      payload.content
    )
    return response.redirect().back()
  }

  async destroy({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.memories.delete({ userId: user.id, via: 'dashboard' }, params.id)
    return response.redirect().back()
  }

  /**
   * Import step 1 (K045/MEM-09): the copyable prompt for the other AI
   * plus the paste box. The prompt template itself is localized
   * content shipped through the memory page messages.
   */
  async showImport({ auth, bouncer, i18n, inertia }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    auth.getUserOrFail()
    return inertia.render('memory/import', {
      maxChars: await this.imports.maxPasteChars(),
      import: null,
      ...pageMessages(i18n, 'memory'),
    })
  }

  /**
   * Import step 2 (K045): classify the paste in-memory and land on
   * the review step. The raw text is never stored or echoed back —
   * only the typed candidates reach the review page.
   */
  async storeImport({ auth, bouncer, i18n, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(
      createMemoryImportPasteValidator(await this.imports.maxPasteChars())
    )
    const created = await this.imports.createFromPaste(
      { userId: user.id, via: 'dashboard' },
      payload.rawText,
      i18n.locale
    )
    return response.redirect().withQs(false).toRoute('memory.importReview', { id: created.id })
  }

  /** Import step 3 (K045): the candidate review list (candidates only). */
  async showImportReview({ auth, bouncer, i18n, inertia, params }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const review = await this.imports.getForReview(user.id, params.id)
    return inertia.render('memory/import', {
      maxChars: await this.imports.maxPasteChars(),
      import: new MemoryImportTransformer(review).toObject(),
      ...pageMessages(i18n, 'memory'),
    })
  }

  /**
   * Import step 3 confirm (K045): save exactly the selected candidates
   * (`source = import`, confirmed — the selection is the MEM-04
   * consent), then PRG back to the memory list with a success flash
   * carrying the saved count (never candidate content).
   */
  async selectImport({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(memoryImportSelectValidator)
    const saved = await this.imports.saveSelected(
      { userId: user.id, via: 'dashboard' },
      params.id,
      payload.indexes
    )
    session.flash(
      'success',
      `${saved.savedCount} ${i18n.t('memory.import.saved.description')}`.trim()
    )
    return response.redirect().withQs(false).toRoute('memory.index')
  }

  /** Cancel (K045): wipe the candidates, save nothing, back to step 1. */
  async cancelImport({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.imports.cancel({ userId: user.id, via: 'dashboard' }, params.id)
    return response.redirect().withQs(false).toRoute('memory.importShow')
  }

  async updateAutoMemory({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateAutoMemoryValidator)
    await this.theme.setAutoMemory({ userId: user.id, via: 'dashboard' }, payload.autoMemory)
    return response.redirect().back()
  }
}
