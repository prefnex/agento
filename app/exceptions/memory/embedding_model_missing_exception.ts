import { Exception } from '@adonisjs/core/exceptions'

/**
 * No enabled catalog model can serve embeddings at the fixed 1024 width
 * (VEC-31/32): memory writes degrade to unembedded rows and recall falls
 * back to the keyword half instead of failing the turn.
 */
export default class EmbeddingModelMissingException extends Exception {
  static status = 503
  static code = 'EMBEDDING_MODEL_MISSING'

  constructor() {
    super('No embedding model is available.', {
      code: 'EMBEDDING_MODEL_MISSING',
      status: 503,
    })
  }
}
