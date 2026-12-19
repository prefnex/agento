import { Exception } from '@adonisjs/core/exceptions'

/**
 * An embedding-capable model was enabled with a width other than the
 * fixed 1024 (VEC-32): the vector store is halfvec(1024), so such a
 * model can never serve recall and the catalog save is rejected.
 */
export default class EmbeddingDimsMismatchException extends Exception {
  static status = 422
  static code = 'AI_EMBEDDING_DIMS_MISMATCH'

  constructor() {
    super('Embedding models must use 1024 dimensions.', {
      code: 'AI_EMBEDDING_DIMS_MISMATCH',
      status: 422,
    })
  }
}
