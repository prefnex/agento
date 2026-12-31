import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ThemeService from '#services/appearance/theme_service'
import MemoryImportService from '#services/memory/memory_import_service'
import MemoryService from '#services/memory/memory_service'
import MemoryDocumentService from '#services/privacy/memory_document_service'
import MemoryTransformer from '#transformers/memory/memory_transformer'
import {
  memoryIndexQueryValidator,
  saveMemoryDocumentValidator,
  updateAutoMemoryValidator,
  updateMemoryValidator,
} from '#validators/memory/memory_validators'

@inject()
export default class MemoriesController {
  constructor(
    private memories: MemoryService,
    private imports: MemoryImportService,
    private theme: ThemeService,
    private memoryDocument: MemoryDocumentService
  ) {}

  async index(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const query = await ctx.request.validateUsing(memoryIndexQueryValidator, {
      data: ctx.request.qs(),
    })
    const [memories, pending, derived, autoMemory, importMaxChars] = await Promise.all([
      this.memories.listSaved(userId, { type: query.type ?? null, search: query.q ?? null }),
      this.memories.listPending(userId),
      this.memories.derivedSiblingsByMemoryId(userId),
      this.theme.isAutoMemoryEnabled(userId),
      this.imports.maxPasteChars(),
    ])
    return ctx.serialize({
      memories: MemoryTransformer.transform(memories),
      pending: MemoryTransformer.transform(pending),
      derived: Object.entries(derived).map(([memoryId, siblings]) => ({
        memoryId,
        memories: siblings.map((memory) => new MemoryTransformer(memory).toObject()),
      })),
      autoMemory,
      importMaxChars,
    })
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { content } = await ctx.request.validateUsing(updateMemoryValidator)
    const memory = await this.memories.updateContent(actor, ctx.params.id, content)
    return ctx.serialize(MemoryTransformer.transform(memory))
  }

  /** Several lines of MEMORY at once (MEM-10). */
  async saveDocument(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.memoryDocument.save(
      actor,
      await ctx.request.validateUsing(saveMemoryDocumentValidator)
    )
    return ctx.response.noContent()
  }

  /** This memory alone. Forgetting it with what came from it is an erasure (FGT-05). */
  async destroy(ctx: HttpContext) {
    await this.memories.delete(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async confirmPending(ctx: HttpContext) {
    await this.memories.confirmPending(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async dismissPending(ctx: HttpContext) {
    await this.memories.dismissPending(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async updateAuto(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { autoMemory } = await ctx.request.validateUsing(updateAutoMemoryValidator)
    await this.theme.setAutoMemory(actor, autoMemory)
    return ctx.response.noContent()
  }
}
