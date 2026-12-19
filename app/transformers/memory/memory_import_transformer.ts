import { BaseTransformer } from '@adonisjs/core/transformers'
import type { MemoryImportResource } from '#services/memory/memory_import_service'

export type MemoryImportCandidateData = {
  index: number
  type: string
  content: string
  sensitive: boolean
}

export type MemoryImportData = {
  id: string
  status: string
  savedCount: number
  expiresAt: string
  candidates: MemoryImportCandidateData[]
}

/**
 * The owner's review payload: typed candidates only. The raw pasted
 * text never exists at this layer (it was dropped at classification),
 * and candidates are only ever serialized to their owner through the
 * import review endpoints.
 */
export default class MemoryImportTransformer extends BaseTransformer<MemoryImportResource> {
  toObject(): MemoryImportData {
    return {
      ...this.pick(this.resource, ['id', 'status', 'savedCount', 'expiresAt']),
      candidates: this.resource.candidates.map((candidate) =>
        this.pick(candidate, ['index', 'type', 'content', 'sensitive'])
      ),
    }
  }
}
