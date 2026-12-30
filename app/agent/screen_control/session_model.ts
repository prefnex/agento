import { inject } from '@adonisjs/core'
import AiGateway, {
  type AiGatewayMessage,
  type AiGenerateTextResult,
  type AiToolDefinition,
} from '#contracts/ai_gateway'
import UsageGate from '#contracts/extensions/usage_gate'
import UsageRecorder from '#contracts/extensions/usage_recorder'
import type ScreenControlSession from '#models/screen_control_session'

/** What the parts of a session pass around. */
export type DeviceSession = ScreenControlSession

/** Every model call of a session, counted (T800 EXT-01, EXT-02). */
@inject()
export default class SessionModel {
  constructor(
    private gateway: AiGateway,
    private usageGate: UsageGate,
    private usageRecorder: UsageRecorder
  ) {}

  async mayAsk({ userId }: ScreenControlSession): Promise<boolean> {
    const answer = await this.usageGate.check({ actor: { userId, via: 'job' }, operation: 'ai' })
    return answer.allowed
  }

  async ask(
    { userId, taskId }: ScreenControlSession,
    messages: AiGatewayMessage[],
    tools: AiToolDefinition[],
    capability: 'vision' | 'chat' = 'vision'
  ): Promise<AiGenerateTextResult> {
    const reply = await this.gateway.generateText({
      userId,
      capability,
      messages,
      tools,
      taskId,
    })
    await this.usageRecorder.record({
      actor: { userId, via: 'job' },
      operation: 'ai',
      provider: reply.providerId,
      model: reply.modelId,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      costMicros: Math.round(reply.providerCostUsd * 1_000_000),
    })
    return reply
  }
}
