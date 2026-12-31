import type AiModel from '#models/ai_model'
import type { AiCapability } from '#models/ai_model'
import type AiProvider from '#models/ai_provider'

export interface ResolvedAiCandidate {
  model: AiModel
  provider: AiProvider
}

/**
 * Who may answer a function, in the order to try them. `chosen` holds the
 * admin's main model then the fallback (AIM-11), and `automatic` every
 * enabled model that can do it, by price tier then priority (AIM-07). The
 * automatic ones answer only when no chosen one is usable.
 */
export interface AiCandidates {
  chosen: ResolvedAiCandidate[]
  automatic: ResolvedAiCandidate[]
  /** The voice the admin chose, for a function that speaks. */
  voice: string | null
}

/**
 * Which models serve which function (T300 AI-08). Postgres is the source;
 * the implementation keeps a copy in the process's memory, so a request
 * makes no query to choose its model.
 *
 * This abstract class is the container token (ARC-21).
 */
export default abstract class AiRouting {
  abstract candidates(capability: AiCapability): Promise<AiCandidates>

  /** Call after a provider, a model or a choice changed and was committed. Never rejects. */
  abstract changed(): Promise<void>
}
