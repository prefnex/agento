import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import VectorStore from '#contracts/vector_store'
import VaultFileEmbeddingRepository from '#repositories/vault/vault_file_embedding_repository'
import EmbeddingService from '#services/memory/embedding_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'

/**
 * Moves a user's files to the current embedding model (AIM-11), like
 * `ReembedService` does for memories. A file's summary is embedded again as
 * it is stored. Only a file with deep-search parts is read again, since its
 * text is never kept (FIL-22).
 */
@inject()
export default class FileReembedService {
  constructor(
    private embeddings: EmbeddingService,
    private vectorStore: VectorStore,
    private repository: VaultFileEmbeddingRepository,
    private understanding: FileUnderstandingService
  ) {}

  /** Users with a file that is not searchable under this model yet. */
  driftedUserIds(model: string): Promise<string[]> {
    return this.repository.findDriftedUserIds(model)
  }

  /** Throws when no summary could be embedded, so the job tries again. */
  async reembedUser(userId: string): Promise<{ done: number; failed: number }> {
    const counts = { done: 0, failed: 0 }
    const candidate = await this.embeddings.resolveCandidate()
    if (!candidate) {
      return counts
    }

    let lastError: unknown = null
    for (const fileId of await this.repository.listStaleSummaries(userId, candidate.modelKey)) {
      try {
        const summary = await this.understanding.decryptSummary(userId, fileId)
        if (!summary) {
          continue
        }
        const embedded = await this.embeddings.embedText(userId, summary)
        await this.vectorStore.store({
          table: 'vault_file_embeddings',
          recordId: fileId,
          chunkIndex: -1,
          ownerId: userId,
          model: embedded.model,
          vector: embedded.vector,
        })
        counts.done += 1
      } catch (error) {
        lastError = error
        counts.failed += 1
        logger
          .use('app')
          .warn(
            { userId, fileId, reason: 'file_reembed_failed', err: error },
            'Re-embed failed for one file; its old vector is kept'
          )
      }
    }
    if (counts.failed > 0 && counts.done === 0) {
      throw new Error('No file could be re-embedded', { cause: lastError })
    }

    const withParts = await this.repository.listStaleChunkFiles(userId, candidate.modelKey)
    if (withParts.length > 0) {
      await this.understanding.backfillDeepChunks(userId, withParts)
    }
    return counts
  }
}
