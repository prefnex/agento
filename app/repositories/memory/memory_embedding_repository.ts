import db from '@adonisjs/lucid/services/db'
import MemoryEmbedding from '#models/memory_embedding'

/**
 * Owns every `memory_embeddings` read the re-embed sweep needs
 * (K061, T204). Writes stay behind the VectorStore contract; this
 * repository only answers the drift question: which users still need
 * (re-)embedding under the currently resolved embedding candidate
 * (VEC-34).
 */
export default class MemoryEmbeddingRepository {
  /**
   * Users who need a re-embed run under `candidateModel` (K061):
   * either their stored embedding models are not exactly
   * `{candidateModel}` (candidate missing entirely, or stale models
   * alongside it), or they hold memories with no embedding row at all
   * (K061-Q2: saved while no model was eligible — those memories are
   * drift too, found with a LEFT JOIN anti-pattern against the
   * candidate model). The re-embed job's chunk query embeds both
   * cases.
   */
  async findDriftedUserIds(candidateModel: string): Promise<string[]> {
    const rows = await MemoryEmbedding.query()
      .select('user_id', 'model')
      .groupBy('user_id', 'model')
      .exec()
    const modelsByUser = new Map<string, Set<string>>()
    for (const row of rows) {
      const models = modelsByUser.get(row.userId) ?? new Set<string>()
      models.add(row.model)
      modelsByUser.set(row.userId, models)
    }
    const drifted = new Set<string>()
    for (const [userId, models] of modelsByUser) {
      if (models.size !== 1 || !models.has(candidateModel)) {
        drifted.add(userId)
      }
    }

    const unembeddedRows = await db
      .query()
      .from('memories')
      .leftJoin('memory_embeddings', (join) => {
        join
          .on('memory_embeddings.memory_id', 'memories.id')
          .andOnVal('memory_embeddings.model', candidateModel)
      })
      .whereNull('memory_embeddings.memory_id')
      .distinct('memories.user_id')
      .select('memories.user_id')
    for (const row of unembeddedRows as unknown as Array<{ user_id: string }>) {
      drifted.add(row.user_id)
    }
    return [...drifted].sort()
  }
}
