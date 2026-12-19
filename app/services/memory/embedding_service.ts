import { inject } from '@adonisjs/core'
import AiGateway from '#contracts/ai_gateway'
import ModelCatalogService from '#services/ai/model_catalog_service'
import AiRequestRejectedException from '#exceptions/ai/ai_request_rejected_exception'
import EmbeddingModelMissingException from '#exceptions/memory/embedding_model_missing_exception'

/** The fixed embedding width (VEC-32): the store is halfvec(1024). */
export const EMBEDDING_DIMS = 1024

export interface EmbeddedText {
  vector: number[]
  /** Catalog model key that computed the vector (VEC-33). */
  model: string
}

/**
 * Computes embeddings through the K037 gateway (which resolves the
 * embedding-capable catalog model, records usage, and honors
 * BYOK/instance keys). The eligible model is pre-resolved here so the
 * vector is only ever stored under the model that produced it
 * (VEC-33) and only at the fixed 1024 width (VEC-32): no enabled
 * embedding model at that width means {@link EmbeddingModelMissingException}
 * and callers degrade instead of storing a wrong-width vector.
 */
@inject()
export default class EmbeddingService {
  constructor(
    private gateway: AiGateway,
    private catalog: ModelCatalogService
  ) {}

  /** The currently eligible embedding model, or null (SCL-13 probe). */
  async resolveCandidate(): Promise<{ id: string; modelKey: string; providerId: string } | null> {
    return this.catalog.resolveEmbeddingCandidate()
  }

  async embedText(userId: string, text: string): Promise<EmbeddedText> {
    const [embedded] = await this.embedTexts(userId, [text])
    return embedded
  }

  /**
   * Batch variant (K061): one gateway call for a chunk of texts, with
   * the same trust-served semantics as {@link embedText} — every vector
   * is validated against the served width and recorded under the model
   * that actually produced it. A short or malformed batch rejects as a
   * whole; callers needing per-text isolation fall back to single
   * calls (see the re-embed service).
   */
  async embedTexts(userId: string, texts: readonly string[]): Promise<EmbeddedText[]> {
    if (texts.length === 0) {
      return []
    }
    const candidate = await this.catalog.resolveEmbeddingCandidate()
    if (!candidate) {
      throw new EmbeddingModelMissingException()
    }
    const result = await this.gateway.embed({ userId, texts: [...texts] })
    // Trust the model the gateway actually served (K043-R3): a different
    // but valid 1024-wide model is good — record ITS key (VEC-33). A
    // wrong width or a vector that does not match the served dims would
    // poison the store: same non-retryable config rejection the gateway
    // raises (R6).
    if (
      result.embeddingDims !== EMBEDDING_DIMS ||
      result.embeddings.length !== texts.length ||
      result.embeddings.some(
        (vector) =>
          !vector ||
          vector.length !== result.embeddingDims ||
          vector.some((value) => !Number.isFinite(value))
      )
    ) {
      throw new AiRequestRejectedException()
    }
    const model =
      result.modelId === candidate.id
        ? candidate.modelKey
        : await this.catalog.findModelKey(result.modelId)
    if (!model) {
      throw new AiRequestRejectedException()
    }
    return result.embeddings.map((vector) => ({ vector, model }))
  }

  /**
   * Degrading variant for memory writes: a missing embedding model
   * (or a rejected embedding call) saves the memory unembedded; the
   * keyword half of recall still finds it.
   */
  async tryEmbedText(userId: string, text: string): Promise<EmbeddedText | null> {
    try {
      return await this.embedText(userId, text)
    } catch {
      return null
    }
  }
}
