import { BaseTransformer } from '@adonisjs/core/transformers'
import type { MemoryResource } from '#services/memory/memory_service'

export type MemoryItemData = {
  id: string
  type: string
  content: string
  sensitive: boolean
  source: string
  sourceMessageId: string | null
  sourceConnectionId: string | null
  confirmedAt: string | null
  createdAt: string
  updatedAt: string
}

/** One row of the `/memory` list: what it is, where it came from, when. */
export default class MemoryTransformer extends BaseTransformer<MemoryResource> {
  toObject(): MemoryItemData {
    return this.pick(this.resource, [
      'id',
      'type',
      'content',
      'sensitive',
      'source',
      'sourceMessageId',
      'sourceConnectionId',
      'confirmedAt',
      'createdAt',
      'updatedAt',
    ])
  }
}
