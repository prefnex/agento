import { Exception } from '@adonisjs/core/exceptions'

export type ConnectorGateCode =
  | 'connection_stopped'
  | 'permission_denied'
  | 'upgrade_required'
  | 'ambiguous_connection'
  | 'account_mismatch'
  | 'connector_disabled'
  | 'approval_required'

export interface ConnectorCandidate {
  connectionId: string
  connector: string
  label: string
  accessLevel: string
}

/**
 * Typed tool-gate refusals (K062, CN-04/INT-13): thrown by
 * `ConnectorToolGate.assertUsable` before any external call. The
 * task runner translates these into a `paused_reason='connection'`
 * pause carrying the upgrade payload — never a silent fallback to
 * another service (INT-13). `upgrade_required` names the missing
 * permission so the UI can offer the exact raise; `ambiguous_connection`
 * lists the candidates instead of guessing (INT-05). Messages never
 * carry tokens or provider payloads (SCR-05).
 */
export default class ConnectorGateException extends Exception {
  static status = 403
  static code = 'CONNECTOR_GATE_REFUSED'

  readonly gateCode: ConnectorGateCode
  readonly connectionId: string | null
  readonly permission: string | null
  readonly candidates: ConnectorCandidate[]

  constructor(input: {
    code: ConnectorGateCode
    connectionId?: string | null
    permission?: string | null
    candidates?: ConnectorCandidate[]
    message: string
  }) {
    super(input.message, { code: 'CONNECTOR_GATE_REFUSED', status: 403 })
    this.gateCode = input.code
    this.connectionId = input.connectionId ?? null
    this.permission = input.permission ?? null
    this.candidates = input.candidates ?? []
  }

  /** JSON-safe shape stored on the paused step / shown to the owner. */
  toPayload(): Record<string, unknown> {
    return {
      error: this.gateCode,
      connectionId: this.connectionId,
      permission: this.permission,
      ...(this.candidates.length > 0 ? { candidates: this.candidates } : {}),
    }
  }
}
