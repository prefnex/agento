import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AssistantDocumentView } from '#services/personalization/assistant_document_service'

export default class AssistantDocumentsTransformer extends BaseTransformer<{
  documents: AssistantDocumentView[]
  canEdit: boolean
  maxLength: number
}> {
  toObject() {
    const { documents, canEdit, maxLength } = this.resource
    return {
      documents: documents.map(({ kind, content, author, updatedAt }) => ({
        kind,
        content,
        author,
        updatedAt: updatedAt?.toISO() ?? null,
      })),
      canEdit,
      maxLength,
    }
  }
}
