import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ApiStateStore } from '#contracts/api_state_store'
import AssistantDocumentRepository from '#repositories/personalization/assistant_document_repository'
import type { AssistantDocumentTexts } from '#services/personalization/assistant_document_kinds'

const CACHE_KIND = 'assistant_documents'
/** Short, so a copy that a failed clear left behind does not live long. */
const CACHE_SECONDS = 600

/**
 * The texts a user wrote, read on every reply (QL-44). Postgres is the
 * truth: without Redis they are read from there (Q-06).
 */
@inject()
export default class AssistantDocumentCache {
  constructor(
    private documents: AssistantDocumentRepository,
    private store: ApiStateStore
  ) {}

  /** Only the documents the user has of their own. */
  async textsForUser(userId: string): Promise<Partial<AssistantDocumentTexts>> {
    const cached = await this.quietly(userId, () => this.store.get(CACHE_KIND, userId))
    if (cached) {
      return cached as Partial<AssistantDocumentTexts>
    }
    const rows = await this.documents.listForUser(userId)
    const texts = Object.fromEntries(rows.map(({ kind, content }) => [kind, content]))
    await this.quietly(userId, () => this.store.put(CACHE_KIND, userId, texts, CACHE_SECONDS))
    return texts
  }

  /** Clears the copy once the change is saved. */
  forgetAfter(trx: TransactionClientContract, userId: string): void {
    trx.after('commit', async () => {
      await this.quietly(userId, () => this.store.take(CACHE_KIND, userId))
    })
  }

  private async quietly(userId: string, work: () => Promise<unknown>): Promise<unknown> {
    try {
      return await work()
    } catch (error) {
      logger.use('app').warn({ err: error, userId }, 'The assistant document cache failed')
      return null
    }
  }
}
