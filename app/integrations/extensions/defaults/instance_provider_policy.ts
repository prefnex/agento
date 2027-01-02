import ProviderPolicy, {
  type ModelActivationDecision,
  type ModelActivationInput,
  type ProviderCredentialSourceDecision,
  type ProviderCredentialSourceInput,
  type ProviderResponsePolicy,
  type ProviderResponsePolicyInput,
} from '#contracts/extensions/provider_policy'

/**
 * The core default `ProviderPolicy` (EXT-16): the instance owner's own
 * choices apply unchanged: the user's stored credential is preferred and
 * the instance provider key applies otherwise, exactly as before — an
 * explicit user-key override stays bound to its provider while other
 * candidates keep their stored keys. Model activation is always allowed
 * and no extra response instructions are added.
 */
export default class InstanceProviderPolicy extends ProviderPolicy {
  async permittedSources(
    _input: ProviderCredentialSourceInput
  ): Promise<ProviderCredentialSourceDecision> {
    return { sources: ['user', 'instance'] }
  }

  async mayActivateModel(_input: ModelActivationInput): Promise<ModelActivationDecision> {
    return { allowed: true }
  }

  async responsePolicy(_input: ProviderResponsePolicyInput): Promise<ProviderResponsePolicy> {
    return { instructions: [] }
  }
}
