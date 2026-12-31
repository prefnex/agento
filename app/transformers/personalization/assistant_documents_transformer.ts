import { BaseTransformer } from '@adonisjs/core/transformers'
import type {
  AssistantDocumentVersionView,
  AssistantDocumentView,
} from '#services/personalization/assistant_document_service'

export class AssistantDocumentsTransformer extends BaseTransformer<{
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

export class AssistantDocumentVersionsTransformer extends BaseTransformer<{
  versions: AssistantDocumentVersionView[]
}> {
  toObject() {
    return {
      versions: this.resource.versions.map(({ id, content, author, createdAt }) => ({
        id,
        content,
        author,
        createdAt: createdAt.toISO()!,
      })),
    }
  }
}
