import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import MemoryImportService from '#services/memory/memory_import_service'
import MemoryImportTransformer from '#transformers/memory/memory_import_transformer'
import {
  createMemoryImportPasteValidator,
  memoryImportSelectValidator,
} from '#validators/memory/memory_validators'

/** Memories from another assistant (MEM-09): paste, review, choose. */
@inject()
export default class MemoryImportsController {
  constructor(private imports: MemoryImportService) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { rawText } = await ctx.request.validateUsing(
      createMemoryImportPasteValidator(await this.imports.maxPasteChars())
    )
    const { id } = await this.imports.createFromPaste(actor, rawText, ctx.i18n.locale)
    ctx.response.status(201)
    const review = await this.imports.getForReview(actor.userId, id)
    return ctx.serialize(MemoryImportTransformer.transform(review))
  }

  async show(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const review = await this.imports.getForReview(userId, ctx.params.id)
    return ctx.serialize(MemoryImportTransformer.transform(review))
  }

  async select(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { indexes } = await ctx.request.validateUsing(memoryImportSelectValidator)
    const { savedCount } = await this.imports.saveSelected(actor, ctx.params.id, indexes)
    return ctx.serialize({ savedCount })
  }

  async destroy(ctx: HttpContext) {
    await this.imports.cancel(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
