import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import MemoryService from '#services/memory/memory_service'
import ThemeService from '#services/appearance/theme_service'
import { pageMessages } from '#services/i18n/page_messages'
import MemoryTransformer from '#transformers/memory/memory_transformer'
import {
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
    private theme: ThemeService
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
    const autoMemory = await this.theme.isAutoMemoryEnabled(user.id)
    return inertia.render('memory/index', {
      memories: memories.map((memory) => new MemoryTransformer(memory).toObject()),
      pendingMemories: pendingMemories.map((memory) => new MemoryTransformer(memory).toObject()),
      autoMemory,
      selectedType: query.type ?? null,
      search: query.q ?? null,
      ...pageMessages(i18n, 'memory'),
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

  async updateAutoMemory({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateAutoMemoryValidator)
    await this.theme.setAutoMemory({ userId: user.id, via: 'dashboard' }, payload.autoMemory)
    return response.redirect().back()
  }
}
