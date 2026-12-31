import logger from '@adonisjs/core/services/logger'
import type { RedisConnection } from '@adonisjs/redis'
import AiRouting, { type AiCandidates, type ResolvedAiCandidate } from '#contracts/ai_routing'
import type { AiCapability } from '#models/ai_model'
import type AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import type AiModelRepository from '#repositories/ai/ai_model_repository'
import type AiProviderRepository from '#repositories/ai/ai_provider_repository'

export const AI_ROUTING_CHANNEL = 'ai:routing:changed'

interface RoutingTable {
  /** Every servable model, in resolution order (AIM-07). */
  servable: ResolvedAiCandidate[]
  choices: Map<string, { modelId: string; fallbackModelId: string | null; voice: string | null }>
}

/**
 * The routing table in memory (T300 AI-08). Redis only announces that
 * something changed: no key and no choice is ever written to it. The copy is
 * kept only while the announcements can be heard. With Redis away, every
 * request reads Postgres, so a process never answers from a stale table.
 *
 * Provider rows are kept as stored, so their keys stay encrypted in memory.
 */
export default class AiRoutingTable extends AiRouting {
  #table: RoutingTable | null = null
  /** Goes up at every change, so a table read before it is never kept. */
  #version = 0
  #listening = false
  #subscribed = false

  /** Without a connection nothing is kept: every call reads Postgres. */
  constructor(
    private providers: AiProviderRepository,
    private models: AiModelRepository,
    private choices: AiFunctionModelRepository,
    private redis: RedisConnection | null = null
  ) {
    super()
  }

  async candidates(capability: AiCapability): Promise<AiCandidates> {
    const table = this.#table ?? (await this.#read())
    const automatic = table.servable.filter(({ model }) => model.capabilities.includes(capability))
    const choice = table.choices.get(capability)
    const chosen = [choice?.modelId, choice?.fallbackModelId].flatMap(
      (id) => automatic.find(({ model }) => model.id === id) ?? []
    )
    return { chosen, automatic, voice: choice?.voice ?? null }
  }

  async changed(): Promise<void> {
    this.#forget()
    try {
      await this.redis?.publish(AI_ROUTING_CHANNEL, 'changed')
    } catch (error) {
      // The other processes lost Redis too, so they keep no table.
      logger.use('app').warn({ err: error }, 'AI routing change could not be announced')
    }
  }

  async #read(): Promise<RoutingTable> {
    this.#listen()
    const version = this.#version
    const [providers, models, choices] = await Promise.all([
      this.providers.listAll(),
      this.models.listServable(),
      this.choices.listAll(),
    ])
    const enabled = new Map(
      providers.flatMap((provider) => (provider.enabled ? [[provider.id, provider]] : []))
    )
    const table: RoutingTable = {
      servable: models.flatMap((model) => {
        const provider = enabled.get(model.providerId)
        return provider ? [{ model, provider }] : []
      }),
      choices: new Map(choices.map((choice) => [choice.function, choice])),
    }
    if (this.#listening && version === this.#version) {
      this.#table = table
    }
    return table
  }

  #forget(): void {
    this.#version += 1
    this.#table = null
  }

  #listen(): void {
    const redis = this.redis
    if (!redis || this.#subscribed) {
      return
    }
    this.#subscribed = true
    const heard = () => {
      this.#forget()
      this.#listening = true
    }
    const lost = () => {
      this.#forget()
      this.#listening = false
    }
    redis.subscribe(AI_ROUTING_CHANNEL, () => this.#forget(), {
      onSubscription: heard,
      onError: () => {
        lost()
        this.#subscribed = false
      },
    })
    redis.on('subscriber:close', lost)
    // A reconnected client may have missed an announcement. Subscribing again
    // is harmless, and its answer says when announcements are heard again.
    redis.on('subscriber:ready', () => {
      redis.ioSubscriberConnection?.subscribe(AI_ROUTING_CHANNEL).then(heard, lost)
    })
    redis.on('subscriber:end', () => {
      lost()
      this.#subscribed = false
    })
  }
}
