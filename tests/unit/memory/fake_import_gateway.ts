import AiGateway, {
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'
import { fakeEmbeddingVector } from './fake_embedding_gateway.ts'

/**
 * Deterministic gateway for K045 import tests: `generateText` returns
 * the canned classifier reply in `classificationText` (and captures
 * every input for assertions), `embed` reuses the K043 fake vectors
 * so selected memories save embedded exactly like production.
 */
export class FakeImportGateway extends AiGateway {
  modelId = 'fake-import-model-id'
  providerId = 'fake-import-provider'
  classificationText = '[]'
  generateInputs: AiGenerateTextInput[] = []
  embedTexts: string[] = []

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    this.generateInputs.push(input)
    return {
      text: this.classificationText,
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: 0,
      modelId: this.modelId,
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async embed(input: AiEmbedInput): Promise<AiEmbedResult> {
    this.embedTexts.push(...input.texts)
    return {
      embeddings: input.texts.map((text) => fakeEmbeddingVector(text)),
      embeddingDims: 1024,
      inputTokens: 10,
      outputTokens: 0,
      cachedTokens: 0,
      modelId: this.modelId,
      providerId: this.providerId,
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('streamText not used by memory import tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}
