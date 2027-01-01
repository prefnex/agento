import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import AiRouting from '#contracts/ai_routing'
import { aiProviderServes, knownVoices } from '#contracts/ai_gateway'
import AiFunctionModelRejectedException from '#exceptions/ai/ai_function_model_rejected_exception'
import { AI_FUNCTIONS, SPEAKING_FUNCTIONS, type AiFunction } from '#models/ai_function_model'
import type AiModel from '#models/ai_model'
import type AiProvider from '#models/ai_provider'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import ModelCatalogService, { type ProviderWithModels } from '#services/ai/model_catalog_service'
import OutboxService from '#services/queue/outbox_service'

/** Name of the drift sweep (see `app/jobs/maintenance/sweep_embedding_drift_job.ts`). */
const SWEEP_EMBEDDING_DRIFT_JOB_NAME = 'maintenance.sweepEmbeddingDrift'

export interface FunctionModelOption {
  model: AiModel
  provider: AiProvider
  /** False when a saved choice can't answer any more, so it is not offered again. */
  usable: boolean
}

export interface FunctionModels {
  name: AiFunction
  modelId: string | null
  fallbackModelId: string | null
  /** Whether the admin also chooses a voice for it. */
  speaks: boolean
  voice: string | null
  options: FunctionModelOption[]
}

export interface ChooseFunctionModelInput {
  /** Null gives the function back to the automatic order (AIM-07). */
  modelId: string | null
  fallbackModelId: string | null
  /** Null speaks with the model's own voice. */
  voice?: string | null
}

function canServe(name: AiFunction, model: AiModel, provider: AiProvider): boolean {
  return (
    provider.enabled &&
    provider.apiKeyEncrypted !== null &&
    model.enabled &&
    model.missingSince === null &&
    model.capabilities.includes(name) &&
    aiProviderServes(name, provider) &&
    (name !== 'embedding' || model.embeddingDims === 1024)
  )
}

/** The admin's choice of the model that serves each function (P020 AIM-11). */
@inject()
export default class FunctionModelService {
  constructor(
    private catalog: ModelCatalogService,
    private choices: AiFunctionModelRepository,
    private routing: AiRouting,
    private activity: ActivityService,
    private outbox: OutboxService
  ) {}

  /** One entry per function, with the models it can use. */
  async list(catalog: ProviderWithModels[]): Promise<FunctionModels[]> {
    const rows = await this.choices.listAll()
    const saved = new Map(rows.map((row) => [row.function, row]))
    const all = catalog.flatMap(({ provider, models }) =>
      models.map((model) => ({ model, provider }))
    )
    return AI_FUNCTIONS.map((name) => {
      const choice = saved.get(name)
      const kept = [choice?.modelId, choice?.fallbackModelId]
      return {
        name,
        modelId: choice?.modelId ?? null,
        fallbackModelId: choice?.fallbackModelId ?? null,
        speaks: SPEAKING_FUNCTIONS.includes(name),
        voice: choice?.voice ?? null,
        options: all.flatMap(({ model, provider }) => {
          const usable = canServe(name, model, provider)
          return usable || kept.includes(model.id) ? [{ model, provider, usable }] : []
        }),
      }
    })
  }

  async choose(actor: Actor, name: AiFunction, input: ChooseFunctionModelInput): Promise<void> {
    const functions = await this.list(await this.catalog.listCatalog())
    const current = functions.find((entry) => entry.name === name)
    const usable = (id: string) =>
      current?.options.find((option) => option.usable && option.model.id === id)?.model
    const { modelId, fallbackModelId } = input
    const main = modelId ? usable(modelId) : null
    const fallback = fallbackModelId ? usable(fallbackModelId) : null
    const voice = (main && SPEAKING_FUNCTIONS.includes(name) && input.voice) || null
    if (
      main === undefined ||
      fallback === undefined ||
      // AIM-07: the fallback stays inside the main model's price tier.
      (fallback && (!main || fallback.id === main.id || fallback.priceTier !== main.priceTier)) ||
      // A model that lists its voices speaks with no other one.
      (main && voice && knownVoices(main).length > 0 && !knownVoices(main).includes(voice))
    ) {
      throw new AiFunctionModelRejectedException()
    }

    await db.transaction(async (trx) => {
      trx.after('commit', () => this.routing.changed())
      if (main) {
        await this.choices.save(
          name,
          { modelId: main.id, fallbackModelId: fallback?.id ?? null, voice },
          trx
        )
      } else {
        await this.choices.clear(name, trx)
      }
      if (name === 'embedding' && current?.modelId !== modelId) {
        // AIM-11: what is stored moves to the new model now, not at the daily sweep.
        await this.outbox.add(null, SWEEP_EMBEDDING_DRIFT_JOB_NAME, {}, trx, {
          jobId: `embedding-drift-${randomUUID()}`,
        })
      }
      await this.activity.append(
        actor,
        {
          action: 'ai_function.updated',
          service: 'ai',
          decisionSource: 'user',
          result: 'success',
          params: {
            function: name,
            ...(modelId ? { modelId } : {}),
            ...(fallbackModelId ? { fallbackModelId } : {}),
            ...(voice ? { voice } : {}),
          },
        },
        trx
      )
    })
  }
}
