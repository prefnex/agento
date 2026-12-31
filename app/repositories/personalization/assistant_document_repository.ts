import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AssistantDocument from '#models/assistant_document'
import AssistantDocumentVersion from '#models/assistant_document_version'

/** The assistant's SOUL and STYLE, and the texts they had before (ACC-45, ACC-46). */
export default class AssistantDocumentRepository {
  listForUser(userId: string, trx?: TransactionClientContract): Promise<AssistantDocument[]> {
    return AssistantDocument.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .exec()
  }

  async upsertForUser(
    userId: string,
    data: { kind: string; content: string; author: string },
    trx: TransactionClientContract
  ): Promise<AssistantDocument> {
    return AssistantDocument.updateOrCreate({ userId, kind: data.kind }, data, { client: trx })
  }

  async deleteForUser(userId: string, kind: string, trx: TransactionClientContract): Promise<void> {
    await AssistantDocument.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', kind)
      .delete()
  }

  /** Every document and older text of the user (K046 everything scope). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<void> {
    await AssistantDocumentVersion.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    await AssistantDocument.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
  }

  /** Newest first. */
  listVersionsForUser(userId: string, kind?: string): Promise<AssistantDocumentVersion[]> {
    return AssistantDocumentVersion.query()
      .withScopes((scope) => scope.forUser(userId))
      .if(kind, (query) => query.where('kind', kind!))
      .orderBy('id', 'desc')
      .exec()
  }

  findVersionForUser(
    userId: string,
    kind: string,
    id: string,
    trx: TransactionClientContract
  ): Promise<AssistantDocumentVersion | null> {
    return AssistantDocumentVersion.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', kind)
      .where('id', id)
      .first()
  }

  /** Keeps one more older text, and only the newest `keep` of them. */
  async addVersion(
    userId: string,
    data: { kind: string; content: string; author: string },
    keep: number,
    trx: TransactionClientContract
  ): Promise<void> {
    await AssistantDocumentVersion.create({ userId, ...data }, { client: trx })
    const kept = AssistantDocumentVersion.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', data.kind)
      .orderBy('id', 'desc')
      .limit(keep)
      .select('id')
    await AssistantDocumentVersion.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('kind', data.kind)
      .whereNotIn('id', kept)
      .delete()
  }
}
