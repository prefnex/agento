import type { ApplicationService } from '@adonisjs/core/types'
import AiGateway from '#contracts/ai_gateway'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import AiAlertService from '#services/ai/ai_alert_service'

/**
 * Binds the {@link AiGateway} contract (AI-01, ARC-21) to the AI SDK
 * gateway. The exhaustion alert hook resolves `AiAlertService` lazily so
 * the gateway singleton never captures a service that itself depends on
 * the gateway (the catalog service does, for fetch-models).
 */
export default class AiServiceProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(AiGateway, () => {
      return new AiSdkGateway(
        new AiProviderRepository(),
        new AiModelRepository(),
        new UsageRecordRepository(),
        undefined,
        async (alert) => {
          const alerts = await this.app.container.make(AiAlertService)
          await alerts.alertExhaustion(alert)
        }
      )
    })
  }
}
