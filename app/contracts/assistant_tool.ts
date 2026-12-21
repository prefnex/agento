import type { VineValidator } from '@vinejs/vine'

/**
 * The assistant tool contract (K039, T301 AG-02): every tool the model
 * may call is defined in code with its classification. The run loop —
 * never the model — decides whether a call executes (AG-03): sensitive
 * and unclassified tools park the turn for approval (K040); only
 * explicitly non-sensitive tools run inline here.
 */
export type ToolExecutionKind = 'inline' | 'isolated'

/** Per-call context handed to a tool execution. */
export interface AssistantToolContext {
  userId: string
  conversationId: string
  taskId: string
  /** Aborts at the per-tool timeout (AG-18); tools should honor it. */
  signal: AbortSignal
  /**
   * K051 R1: ids of THIS turn's file-attachment messages, set by the
   * runner from the pending burst — tools that act on the current
   * turn's attachment (save-to-vault) resolve through here and never
   * accept a model-supplied message id.
   */
  attachmentMessageIds?: readonly string[]
  /**
   * K063-R2: the connection the runner (or turn loop) gated BEFORE
   * execution for a tool declaring `connectionPermission` — from
   * the step's bound connection. Tools MUST execute against this
   * account; args naming a different one are a typed refusal,
   * never a silent switch.
   */
  gatedConnectionId?: string
  /**
   * K064-R5: true when this execution carries an approved approval
   * (runner approved path / turn-loop approved step). Tools whose
   * classification could change between approval and execution
   * (TOCTOU re-checks) must never use this to bypass the approval —
   * it only ever confirms the approval already happened.
   */
  approved?: boolean
  /**
   * K085: the channel this turn is delivered on (`telegram`, ...), or
   * null for dashboard-side turns. Channel-bound tools (reactions)
   * act only on that channel.
   */
  channel?: string | null
}

/** The per-turn facts a tool's availability may depend on (K085). */
export interface AssistantToolTurn {
  channel: string | null
}

export interface AssistantTool {
  name: string
  description: string
  /**
   * Sensitivity classification (AG-02, APR-11): `false` = non-sensitive
   * (may execute inline now); `true` = sensitive (approval required).
   * Omitted means unclassified — treated as sensitive, always.
   */
  sensitive?: boolean
  /**
   * Execution class (AG-02, EX-01/EX-03): `inline` in the worker or
   * `isolated` in the exec queue (T305). Omitted means unclassified —
   * treated as isolated, always (EX-03), exactly like an unclassified
   * tool is sensitive. Every production tool declares its class
   * explicitly; the default exists so a forgotten classification can
   * never run untrusted code inside the worker.
   */
  execution?: ToolExecutionKind
  /**
   * Network allowlist for an `isolated` tool (EX-14): hostnames or
   * public IPs the executor-side container may reach. Empty/absent
   * means no network access. Ignored for inline tools.
   */
  networkAllowlist?: readonly string[]
  /**
   * Id of the credential an `isolated` tool needs (EX-15/EX-18) —
   * never the secret value. The worker prepares/sends with the
   * secret itself; the executor only ever sees this reference.
   */
  credentialRef?: string
  /** JSON Schema offered to the model for this tool's arguments. */
  parametersSchema: Record<string, unknown>
  /** Vine validator for arguments before execution (ARC-42). */
  parametersValidator: VineValidator<any, any>
  /**
   * K062 (CN-03/CN-04): the INT-14 connection permission this tool
   * needs. When set, the task runner asserts the tool gate for the
   * step's connection (or the validated `connectionId` argument)
   * BEFORE claiming the step; a typed refusal pauses the task at
   * `paused_reason='connection'` with the upgrade payload instead
   * of executing. Connector tools also gate inside `execute` via
   * `ConnectionService.getUsableAccessToken` (defense in depth for
   * the chat path, which has no runner pause).
   */
  connectionPermission?: string
  /**
   * K064 (INT-31): deterministic per-call sensitivity classifier
   * owned by the tool module — computed from VALIDATED args (and,
   * for updates, the existing resource), never from the model's
   * claim. Classification sites (planner step creation, runner,
   * chat turn loop) run the tool's `parametersValidator` FIRST
   * (K063-R3/K064-R3 validate-then-classify; malformed args follow
   * the existing invalid-args path and never park); any classifier
   * failure fails safe to sensitive=true. Lowering below the static
   * classification additionally requires `classifierMayLowerSensitivity`.
   */
  classifySensitivity?: (
    ctx: AssistantToolContext,
    args: Record<string, unknown>
  ) => Promise<boolean>
  /**
   * K064-R4: explicit opt-in for a classifier to LOWER sensitivity
   * below the static `sensitive` classification (e.g. INT-31
   * personal calendar events). Without this, a classifier may only
   * RAISE sensitivity (static || classifier). Only tools whose
   * module owns a deterministic rule may set this.
   */
  classifierMayLowerSensitivity?: boolean
  /**
   * K085: when set, the tool is offered to the model only on turns
   * for which this returns true (for example reactions, offered only
   * on a channel that supports them). A tool with this hook is never
   * offered where the turn is unknown.
   */
  isAvailable?(turn: AssistantToolTurn): boolean
  /** K085: a per-turn description override (e.g. the channel's allowed emoji). */
  describeFor?(turn: AssistantToolTurn): string
  /** K085: a per-turn parameters schema override (e.g. a closed list of allowed emoji). */
  parametersSchemaFor?(turn: AssistantToolTurn): Record<string, unknown>
  /**
   * K085: a line added to the system prompt on turns where the tool is
   * offered, for tools the model should use on its own initiative
   * (a reaction), not only when the user asks.
   */
  promptHint?(turn: AssistantToolTurn): string
  /**
   * Runs the tool with already-validated arguments. The return value is
   * fed back to the model as a JSON tool result, so it must be
   * JSON-serializable. Secrets never arrive through here (K041).
   */
  execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown>
}

/** AG-02/APR-11: anything not explicitly classified non-sensitive is sensitive. */
export function isSensitiveTool(tool: AssistantTool | undefined): boolean {
  return tool === undefined || tool.sensitive !== false
}

/**
 * K064: effective sensitivity for one call — the tool's dynamic
 * classifier when declared (fail-safe sensitive on any throw),
 * else the static AG-02 classification.
 */
export async function resolveToolSensitive(
  tool: AssistantTool | undefined,
  ctx: AssistantToolContext,
  args: Record<string, unknown>
): Promise<boolean> {
  if (!tool) {
    return true
  }
  if (tool.classifySensitivity) {
    try {
      const classified = await tool.classifySensitivity(ctx, args)
      // K064-R4: lowering below the static classification requires
      // the tool's explicit opt-in; otherwise classifiers only raise.
      if (!classified && tool.sensitive !== false && !tool.classifierMayLowerSensitivity) {
        return true
      }
      return classified
    } catch {
      return true
    }
  }
  return tool.sensitive !== false
}

/** AG-02/EX-03: the execution class; unclassified tools are isolated. */
export function toolExecutionKind(tool: AssistantTool): ToolExecutionKind {
  return tool.execution ?? 'isolated'
}
