import type { ApprovalPreview } from '#contracts/approval_preview'
import type { ScreenControlAvailability } from '#contracts/screen_control'
import type { VineValidator } from '@vinejs/vine'

/**
 * The assistant tool contract (K039, T301 AG-02): every tool the model
 * may call is defined in code with its classification. The run loop —
 * never the model — decides whether a call executes (AG-03): sensitive
 * and unclassified tools park the turn for approval (K040); only
 * explicitly non-sensitive tools run inline here.
 */
export type ToolExecutionKind =
  | 'inline'
  | 'isolated'
  /** In the app on the user's device, inside a screen control session only (T306 DC-12). */
  | 'device'

/** Name of the K086 meta-tool that loads tool categories on demand. */
export const LOAD_TOOLS_TOOL_NAME = 'load_tools'

/**
 * K086 (AG-19): the closed catalog of assistant tool categories.
 * Every non-proactive, non-meta tool MUST declare one of these ids;
 * registering a tool without one throws in `AssistantToolRegistry`.
 */
export const TOOL_CATEGORY_CATALOG = [
  { id: 'memory', purpose: 'Forget stored memories, topics, conversations, or files' },
  {
    id: 'personalization',
    purpose: 'Update the assistant name, personality, or speaking style',
  },
  { id: 'vault', purpose: 'Find, read, save, and send files in the encrypted vault' },
  { id: 'tasks', purpose: 'Create and manage multi-step tasks and goals' },
  { id: 'reminders', purpose: 'Create, list, snooze, or cancel reminders and scheduled messages' },
  { id: 'monitors', purpose: 'Create, list, and stop change, date, or price watches' },
  { id: 'spaces', purpose: 'Create spaces and organize items into them' },
  { id: 'connections', purpose: 'Inspect and select connected external accounts' },
  { id: 'gmail', purpose: 'Search, read, draft, organize, send, and trash Gmail messages' },
  { id: 'calendar', purpose: 'List, create, update, and delete Google Calendar events' },
  { id: 'drive', purpose: 'Search, read, create, edit, share, and trash Google Drive files' },
  { id: 'notion', purpose: 'Search, read, query, create, update, and archive Notion pages' },
  {
    id: 'facebook',
    purpose: 'Read insights and draft, publish, reply, schedule, or delete Facebook Page posts',
  },
] as const

export type ToolCategoryId = (typeof TOOL_CATEGORY_CATALOG)[number]['id']

export interface ToolCategoryDefinition {
  readonly id: ToolCategoryId
  readonly purpose: string
}

export const TOOL_CATEGORIES_BY_ID: ReadonlyMap<ToolCategoryId, ToolCategoryDefinition> = new Map(
  TOOL_CATEGORY_CATALOG.map((entry) => [entry.id, entry])
)

/**
 * K086 (AG-19): fallback pinned tools for a user with no 30-day tool
 * call history yet (3–5 everyday core tools, by exact registered name).
 */
export const DEFAULT_PINNED_TOOLS: readonly string[] = [
  'create_reminder',
  'find_vault_files',
  'create_task',
  'forget',
]

export function isKnownToolCategory(id: string): id is ToolCategoryId {
  return TOOL_CATEGORIES_BY_ID.has(id as ToolCategoryId)
}

/**
 * K086 (AG-19): proactive tools (`promptHint` set, e.g. reactions) and
 * the `load_tools` meta-tool are exempt from declaring a category.
 */
export function isToolCategoryExempt(tool: Pick<AssistantTool, 'name' | 'promptHint'>): boolean {
  return tool.name === LOAD_TOOLS_TOOL_NAME || typeof tool.promptHint === 'function'
}

export interface AvailableCategoryTool {
  readonly name: string
  readonly summary: string
}

export interface AvailableToolCategory {
  readonly id: ToolCategoryId
  readonly purpose: string
  readonly tools: readonly AvailableCategoryTool[]
}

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
  /** The turn's screen control state, as in {@link AssistantToolTurn} (T306 DC-01). */
  screenControl?: ScreenControlAvailability
}

/**
 * K087: one enabled assistant preset prefetched per turn by
 * `AssistantRunService`, with its label already resolved to the user's
 * locale (falling back to English, then any non-empty label).
 */
export interface AvailableAssistantPreset {
  readonly id: string
  readonly kind: 'personality' | 'style'
  readonly label: string
}

/** The per-turn facts a tool's availability may depend on (K085, K086, K087). */
export interface AssistantToolTurn {
  channel: string | null
  /**
   * APR-25: the user is asked before every tool call. A tool that only
   * decorates the chat hides itself here, so it never raises an approval.
   */
  asksAlways?: boolean
  /**
   * K086: categories with at least one available tool on this turn,
   * populated by `AssistantToolRegistry` for `load_tools`'s dynamic
   * description, schema, and validation.
   */
  availableCategories?: readonly AvailableToolCategory[]
  /**
   * K087: enabled personalization presets prefetched by the run
   * service from the turn's `listEnabledPresets()` read, for
   * `update_assistant_profile`'s synchronous `describeFor`.
   */
  availableAssistantPresets?: readonly AvailableAssistantPreset[]
  /** Whether a screen can be controlled on this turn (T306 DC-01). */
  screenControl?: ScreenControlAvailability
  /** They are getting to know each other in this conversation (P004 ACC-47). */
  isWelcome?: boolean
}

export interface AssistantTool {
  name: string
  description: string
  /**
   * K086 (AG-19): category id from {@link TOOL_CATEGORY_CATALOG}.
   * Proactive tools (`promptHint` set) and `load_tools` are exempt;
   * registering any other tool without a known category throws.
   */
  category?: ToolCategoryId
  /**
   * K086 (AG-19): short model-facing purpose (a few words) shown
   * beside the tool name in `load_tools`'s category listing.
   */
  summary?: string
  /**
   * Sensitivity classification (AG-02, APR-11): `false` = non-sensitive
   * (may execute inline now); `true` = sensitive (approval required).
   * Omitted means unclassified — treated as sensitive, always.
   */
  sensitive?: boolean
  /**
   * Runs without asking even for a user who is asked before every tool
   * call (APR-25). Only for a tool that takes a permission back.
   */
  neverAsks?: boolean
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
   * K136: what this call is about, by name, for the card the user decides
   * on (APR-13). Arguments are validated first. See {@link previewToolCall}.
   */
  previewApproval?(
    ctx: AssistantToolContext,
    args: Record<string, unknown>
  ): Promise<ApprovalPreview | null>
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
  /** K086: a per-turn Vine validator override (e.g. categories available on this turn). */
  parametersValidatorFor?(turn: AssistantToolTurn): VineValidator<any, any>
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

/** The user waits for the question, so the service gets a short time to answer. */
const PREVIEW_TIMEOUT_MS = 5_000

/** What a call is about, or null. Asking the user never depends on it. */
export async function previewToolCall(
  tool: AssistantTool | undefined,
  ctx: Omit<AssistantToolContext, 'signal'>,
  args: Record<string, unknown>
): Promise<ApprovalPreview | null> {
  if (!tool?.previewApproval) {
    return null
  }
  const signal = AbortSignal.timeout(PREVIEW_TIMEOUT_MS)
  const tooLate = new Promise<null>((resolve) => {
    signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  try {
    const validated = await tool.parametersValidator.validate(args)
    return await Promise.race([tool.previewApproval({ ...ctx, signal }, validated), tooLate])
  } catch {
    return null
  }
}

/** AG-02/EX-03: the execution class; unclassified tools are isolated. */
export function toolExecutionKind(tool: AssistantTool): ToolExecutionKind {
  return tool.execution ?? 'isolated'
}
