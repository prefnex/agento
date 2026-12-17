/**
 * Stable extension-point contract (EXT-03, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * Caller rule (OSS-08): the very first account on an empty instance is always
 * admitted as `instance_admin` without consulting `RegistrationGate`.
 */
export interface RegistrationGateInput {
  email: string
  fullName?: string | null
  token?: string | null
  locale?: string
}

export type RegistrationGateDecision =
  | { status: 'admit' }
  | { status: 'wait'; reasonCode: string }
  | { status: 'reject'; reasonCode: string }

export default abstract class RegistrationGate {
  abstract evaluate(input: RegistrationGateInput): Promise<RegistrationGateDecision>
}
