import AiGateway, {
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'

const SYNONYMS: Record<string, string> = {
  allergic: 'allergy',
  allergies: 'allergy',
  avoiding: 'avoid',
  foods: 'food',
  peanuts: 'peanut',
}

/**
 * Deterministic stand-in embedding (K037 fake pattern): a sparse
 * bag-of-words hashing vector with a small synonym table, so a
 * paraphrase sharing meaning-bearing tokens lands close to its memory
 * while unrelated texts stay far. 1024 dims, like the real store.
 */
export function fakeEmbeddingVector(text: string): number[] {
  const vector = new Array<number>(1024).fill(0)
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  for (const raw of tokens) {
    const token = SYNONYMS[raw] ?? raw
    let hash = 0
    for (const char of token) {
      hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
    }
    vector[hash % 1024] += 1
  }
  return vector
}

export class FakeEmbeddingGateway extends AiGateway {
  modelId = 'fake-embedding-model-id'
  providerId = 'fake-embedding-provider'
  /** Every embed call's texts, for assertions. */
  embedTexts: string[] = []
  /** K043-R3 variant: serve a different catalog model than pre-resolved. */
  servedModelId: string | null = null
  /** K043-R7 variants: lie about the served width… */
  servedDims: number | null = null
  /** …or return flat-out wrong vectors (wrong length / empty). */
  embeddingsOverride: number[][] | null = null
  /** K061 variant: exact texts the gateway rejects (per-memory failure). */
  rejectTexts: string[] = []
  /** K061: number of embed calls, for chunk-batching assertions. */
  embedCalls = 0

  async embed(input: AiEmbedInput): Promise<AiEmbedResult> {
    this.embedCalls += 1
    if (input.texts.some((text) => this.rejectTexts.includes(text))) {
      throw new Error('fake gateway rejects this text')
    }
    this.embedTexts.push(...input.texts)
    return {
      embeddings: this.embeddingsOverride ?? input.texts.map((text) => fakeEmbeddingVector(text)),
      embeddingDims: this.servedDims ?? 1024,
      inputTokens: 10,
      outputTokens: 0,
      cachedTokens: 0,
      modelId: this.servedModelId ?? this.modelId,
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async generateText(_input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    throw new Error('generateText not used by memory tests')
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('streamText not used by memory tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}
