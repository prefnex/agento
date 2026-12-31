import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import MemoryService from '#services/memory/memory_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import MemoryDocumentService from '#services/privacy/memory_document_service'
import MemoryTransformer from '#transformers/memory/memory_transformer'
import AssistantDocumentsTransformer from '#transformers/personalization/assistant_documents_transformer'
import AssistantDocumentVersionsTransformer from '#transformers/personalization/assistant_document_versions_transformer'
import { saveMemoryDocumentValidator } from '#validators/memory/memory_validators'
import {
  assistantDocumentParamsValidator,
  assistantFileParamsValidator,
  saveAssistantDocumentValidator,
} from '#validators/personalization/assistant_validators'

/** The assistant's SOUL, STYLE and MEMORY in one editor (ACC-45, ACC-46, MEM-10). */
@inject()
export default class AssistantFilesController {
  constructor(
    private documents: AssistantDocumentService,
    private memories: MemoryService,
    private memoryDocument: MemoryDocumentService
  ) {}

  async show({ auth, bouncer, i18n, inertia, request }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { id: userId } = auth.getUserOrFail()
    const { params } = await request.validateUsing(assistantFileParamsValidator)
    const { file } = params
    const [documents, versions, memories, derivedByMemoryId] = await Promise.all([
      this.documents.list(userId),
      file === 'memory' ? [] : this.documents.listVersions(userId, file),
      this.memories.listSaved(userId),
      this.memories.derivedSiblingsByMemoryId(userId),
    ])
    return inertia.render('assistant/files', {
      file,
      ...new AssistantDocumentsTransformer(documents).toObject(),
      ...new AssistantDocumentVersionsTransformer({ versions }).toObject(),
      memories: memories.map((memory) => new MemoryTransformer(memory).toObject()),
      derivedByMemoryId,
      ...pageMessages(i18n, 'assistant'),
    })
  }

  async update({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { id: userId } = auth.getUserOrFail()
    const { params } = await request.validateUsing(assistantDocumentParamsValidator)
    await this.documents.save(
      { userId, via: 'dashboard' },
      params.kind,
      await request.validateUsing(saveAssistantDocumentValidator)
    )
    return response.redirect().back()
  }

  async updateMemory({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { id: userId } = auth.getUserOrFail()
    await this.memoryDocument.save(
      { userId, via: 'dashboard' },
      await request.validateUsing(saveMemoryDocumentValidator)
    )
    return response.redirect().back()
  }

  async restore({ auth, bouncer, params: { id }, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { id: userId } = auth.getUserOrFail()
    const { params } = await request.validateUsing(assistantDocumentParamsValidator)
    await this.documents.restore({ userId, via: 'dashboard' }, params.kind, id)
    return response.redirect().back()
  }
}
