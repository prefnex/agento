import { inject } from '@adonisjs/core'
import VectorStore from '#contracts/vector_store'
import VaultRepository from '#repositories/vault/vault_repository'
import ThemeService from '#services/appearance/theme_service'
import VaultKeyService, { unwrapFileKey } from '#services/keys/vault_key_service'
import EmbeddingService from '#services/memory/embedding_service'

export interface VaultFileCandidate {
  fileId: string
  name: string
  mimeType: string
  /** First chars of the decrypted ENC-40 summary, or null pre-understanding. */
  summaryExcerpt: string | null
  /** Cosine similarity from the semantic half; 0 for name-only hits. */
  score: number
}

/**
 * The one confident-match bar (VLT-03): a top semantic score at or
 * above this cosine attaches the file directly; below it the caller
 * presents the ranked choices. 0.85 is deliberately high — attaching
 * the wrong contract is worse than asking.
 */
export const CONFIDENT_MATCH_THRESHOLD = 0.85

const SUMMARY_EXCERPT_CHARS = 220

/**
 * Describe-to-find search over the vault (K051, VLT-03/VEC-13):
 * hybrid over live file NAMES (keyword half — summaries are
 * encrypted, so content keywords cannot be matched in SQL) and
 * summary/chunk EMBEDDINGS (semantic half), merged round-robin
 * exactly like memory recall (semantic leads). Deep chunks join the
 * semantic half only while the ENC-42 preference is on. Owner-only
 * everywhere; a missing embedding model degrades to name search.
 */
@inject()
export default class FileSearchService {
  constructor(
    private embeddings: EmbeddingService,
    private vectorStore: VectorStore,
    private vaultRepository: VaultRepository,
    private vaultKeys: VaultKeyService,
    private theme: ThemeService
  ) {}

  async searchByDescription(
    userId: string,
    queryText: string,
    limit = 5
  ): Promise<VaultFileCandidate[]> {
    const query = queryText.trim()
    if (!query || limit <= 0) {
      return []
    }

    const deep = await this.theme.isDeepFileSearchEnabled(userId)
    const semanticScores = new Map<string, number>()
    const semantic: string[] = []
    const embedded = await this.embeddings.tryEmbedText(userId, query).catch(() => null)
    if (embedded) {
      const hits = await this.vectorStore
        .searchByVector({
          table: 'vault_file_embeddings',
          ownerId: userId,
          vector: embedded.vector,
          model: embedded.model,
          limit,
          summaryOnly: !deep,
        })
        .catch(() => [])
      for (const hit of hits) {
        semantic.push(hit.recordId)
        semanticScores.set(hit.recordId, hit.score)
      }
    }

    const keyword = await this.vectorStore
      .searchByKeyword({
        table: 'vault_file_embeddings',
        ownerId: userId,
        query,
        limit,
      })
      .catch(() => [])

    const merged: string[] = []
    const seen = new Set<string>()
    const rounds = Math.max(semantic.length, keyword.length)
    for (let index = 0; index < rounds && merged.length < limit; index++) {
      const keywordId = keyword[index]?.recordId
      for (const id of [semantic[index], keywordId]) {
        if (id && !seen.has(id) && merged.length < limit) {
          seen.add(id)
          merged.push(id)
        }
      }
    }
    if (merged.length === 0) {
      return []
    }

    const files = await this.vaultRepository.findLiveFilesByIds(userId, merged)
    const byId = new Map(files.map((file) => [file.id, file]))
    const candidates: VaultFileCandidate[] = []
    for (const id of merged) {
      const file = byId.get(id)
      if (!file) {
        continue
      }
      candidates.push({
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        summaryExcerpt: await this.summaryExcerpt(userId, file),
        score: semanticScores.get(id) ?? 0,
      })
    }
    return candidates
  }

  /** The single confident match, when the top candidate clears the bar. */
  confidentMatch(candidates: readonly VaultFileCandidate[]): VaultFileCandidate | null {
    const top = candidates[0]
    return top && top.score >= CONFIDENT_MATCH_THRESHOLD ? top : null
  }

  private async summaryExcerpt(
    userId: string,
    file: { summaryEncrypted: Buffer | null; userKeyId: string }
  ): Promise<string | null> {
    if (!file.summaryEncrypted) {
      return null
    }
    try {
      const rawKey = await this.vaultKeys.rawKeyForUserKey(userId, file.userKeyId)
      const plaintext = await unwrapFileKey(rawKey, Buffer.from(file.summaryEncrypted))
      return new TextDecoder().decode(plaintext).slice(0, SUMMARY_EXCERPT_CHARS)
    } catch {
      return null
    }
  }
}
