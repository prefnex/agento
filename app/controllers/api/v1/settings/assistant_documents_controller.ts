import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import AssistantDocumentsTransformer from '#transformers/personalization/assistant_documents_transformer'
import AssistantDocumentVersionsTransformer from '#transformers/personalization/assistant_document_versions_transformer'
import {
  assistantDocumentParamsValidator,
  saveAssistantDocumentValidator,
} from '#validators/personalization/assistant_validators'

/** The assistant's SOUL and STYLE (ACC-45, ACC-46). */
@inject()
export default class AssistantDocumentsController {
  constructor(private documents: AssistantDocumentService) {}

  async index(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    return ctx.serialize(
      new AssistantDocumentsTransformer(await this.documents.list(userId)).toObject()
    )
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { params } = await ctx.request.validateUsing(assistantDocumentParamsValidator)
    await this.documents.save(
      actor,
      params.kind,
      await ctx.request.validateUsing(saveAssistantDocumentValidator)
    )
    return ctx.response.noContent()
  }

  async versions(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const { params } = await ctx.request.validateUsing(assistantDocumentParamsValidator)
    const versions = await this.documents.listVersions(userId, params.kind)
    return ctx.serialize(new AssistantDocumentVersionsTransformer({ versions }).toObject())
  }

  async restore(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { params } = await ctx.request.validateUsing(assistantDocumentParamsValidator)
    await this.documents.restore(actor, params.kind, ctx.params.id)
    return ctx.response.noContent()
  }
}
