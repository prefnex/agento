import UsageGate, {
  type UsageGateDecision,
  type UsageGateInput,
} from '#contracts/extensions/usage_gate'

/**
 * Default `UsageGate` implementation (EXT-01, K010-Q1): always allows work.
 */
export default class AllowAllUsageGate extends UsageGate {
  async check(_input: UsageGateInput): Promise<UsageGateDecision> {
    return { allowed: true }
  }
}
