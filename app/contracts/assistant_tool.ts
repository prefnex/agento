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
   * Execution class (AG-02): `inline` in the worker or `isolated` in the
   * exec queue (T305). Stored metadata in K039; omitted reads as inline.
   */
  execution?: ToolExecutionKind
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

/** AG-02: the execution class, defaulting to inline when unclassified. */
export function toolExecutionKind(tool: AssistantTool): ToolExecutionKind {
  return tool.execution ?? 'inline'
}
