import { inject } from '@adonisjs/core'
import AiGateway, {
  type AiGatewayMessage,
  type AiGenerateTextResult,
  type AiToolDefinition,
} from '#contracts/ai_gateway'
import UsageGate from '#contracts/extensions/usage_gate'
import type ScreenControlSession from '#models/screen_control_session'

/** What the parts of a session pass around. */
export type DeviceSession = ScreenControlSession

/**
 * Every model call of a session, counted once (T800 EXT-01, EXT-02,
 * EXT-15): `mayAsk` is the session-level probe the loops ask before
 * deciding to think, and per-attempt admission/completion happens in
 * the gateway's usage lifecycle — this wrapper records nothing itself,
 * so one call through the gateway is counted exactly once.
 */
@inject()
export default class SessionModel {
  constructor(
    private gateway: AiGateway,
    private usageGate: UsageGate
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
    return this.gateway.generateText({
      userId,
      capability,
      messages,
      tools,
      taskId,
    })
  }
}
