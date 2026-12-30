import UsageRecorder from '#contracts/extensions/usage_recorder'

/**
 * Default `UsageRecorder` (EXT-02): nothing is left to do, because
 * `AiGateway` already stores every call in `usage_records` (AI-03).
 */
export default class GatewayUsageRecorder extends UsageRecorder {
  async record(): Promise<void> {}
}
