import type { ApplicationService } from '@adonisjs/core/types'
import VectorStore from '#contracts/vector_store'
import PgVectorStore from '#integrations/vector/pgvector_store'

/**
 * Binds the {@link VectorStore} contract (T201 VEC-02) to the pgvector
 * adapter — the only adapter while the VEC-10..12 transfer conditions
 * are unmet. Services depend on the contract only (ARC-21).
 */
export default class VectorStoreProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(VectorStore, () => new PgVectorStore())
  }
}
