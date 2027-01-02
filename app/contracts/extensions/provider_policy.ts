import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-16, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * Generic provider policy: which credential origin may serve a call, whether
 * a catalog model may be activated, and which response instructions apply to
 * text calls. The standalone default follows the instance owner's own
 * settings and choices (the instance provider key applies unless a call is
 * bound to a user credential, activation is always allowed, and no extra
 * response instructions are added).
 *
 * Source stability (EXT-16, AI-04, AI-05): the permitted sources are checked
 * before primary and fallback selection, so retries and fallbacks keep the
 * same allowed origin. Under a user-only decision a missing, rejected or
 * expired user credential never falls back to the instance credential.
 * These checks never replace `UsageGate`/`UsageLifecycle` admission or
 * completion on the resulting call.
 *
 * Metadata here is actor, provider/model identity and capability codes
 * only: never key material, prompts or other protected payloads (P009,
 * T600).
 */
export type CredentialSource = 'user' | 'instance'

export interface ProviderCredentialSourceInput {
  actor: Actor
  providerId: string
  capability: string
  /** True when this call carries an explicit user-key override. */
  explicitUserKey: boolean
}

export interface ProviderCredentialSourceDecision {
  /**
   * Origins permitted for this provider and call, in preference order.
   * An empty list permits none, so the candidate cannot serve.
   */
  sources: readonly CredentialSource[]
}

export interface ModelActivationInput {
  actor: Actor
  providerId: string
  modelId?: string | null
  modelKey?: string | null
  capabilities: readonly string[]
}

export type ModelActivationDecision = { allowed: true } | { allowed: false; reasonCode: string }

export interface ProviderResponsePolicyInput {
  actor: Actor
  capability: string
}

export interface ProviderResponsePolicy {
  /** Extra system instructions prepended to text calls; empty = none. */
  instructions: readonly string[]
}

export default abstract class ProviderPolicy {
  /** Which credential origins may serve one provider for one call. */
  abstract permittedSources(
    input: ProviderCredentialSourceInput
  ): Promise<ProviderCredentialSourceDecision>
  /** Whether a catalog model may be enabled before it is persisted. */
  abstract mayActivateModel(input: ModelActivationInput): Promise<ModelActivationDecision>
  /** Response instructions applied to text (agent) calls. */
  abstract responsePolicy(input: ProviderResponsePolicyInput): Promise<ProviderResponsePolicy>
}
