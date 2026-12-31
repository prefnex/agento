import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AssistantDocumentVersionView } from '#services/personalization/assistant_document_service'

export default class AssistantDocumentVersionsTransformer extends BaseTransformer<{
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
