import { inject } from '@adonisjs/core'
import type { Actor } from '#services/actor'
import MemoryService, { type CreateMemoryInput } from '#services/memory/memory_service'
import ErasureService from '#services/privacy/erasure_service'

/** What the user did to the lines of MEMORY. A memory they did not touch is not in it. */
export interface MemoryDocumentChanges {
  added: Pick<CreateMemoryInput, 'type' | 'content'>[]
  changed: { id: string; content: string }[]
  removed: string[]
}

/**
 * The user's memories edited as one document (P006 MEM-10). Only the lines
 * they touched arrive, so a memory learned while the editor was open stays.
 */
@inject()
export default class MemoryDocumentService {
  constructor(
    private memories: MemoryService,
    private erasures: ErasureService
  ) {}

  async save(actor: Actor, { added, changed, removed }: MemoryDocumentChanges): Promise<void> {
    for (const id of new Set(removed)) {
      // Forgetting takes what was learned with it (FGT-05), maybe another line of these.
      if (await this.isSaved(actor, id)) {
        await this.erasures.eraseImmediate(actor, 'item', { memoryId: id })
      }
    }
    for (const { id, content } of changed) {
      if (await this.isSaved(actor, id)) {
        await this.memories.updateContent(actor, id, content)
      }
    }
    for (const { type, content } of added) {
      await this.memories.create(actor, { type, content, source: 'dashboard' })
    }
  }

  private async isSaved({ userId }: Actor, id: string): Promise<boolean> {
    const saved = await this.memories.listSaved(userId)
    return saved.some((memory) => memory.id === id)
  }
}
