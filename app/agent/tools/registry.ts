import type { AiToolDefinition } from '#contracts/ai_gateway'
import type { AssistantTool, AssistantToolTurn } from '#contracts/assistant_tool'

/**
 * The assistant tool registry (K039, AG-02): collects the tool modules
 * defined in code. Zero production tools ship in K039 — external-service
 * tools land with R38; tests register fakes. Registration is explicit
 * (a module registers its tools at composition time), so nothing runs
 * that was not deliberately listed here.
 */
export default class AssistantToolRegistry {
  private tools = new Map<string, AssistantTool>()

  register(tool: AssistantTool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Assistant tool "${tool.name}" is already registered`)
    }
    this.tools.set(tool.name, tool)
  }

  get(name: string): AssistantTool | undefined {
    return this.tools.get(name)
  }

  list(): AssistantTool[] {
    return [...this.tools.values()]
  }

  /**
   * Gateway definitions (JSON Schema form) for one model call. With a
   * `turn`, tools declaring `isAvailable` are offered only when it
   * returns true, and `describeFor` overrides the description. Without
   * a turn, such tools are left out (K085).
   */
  definitions(turn?: AssistantToolTurn): AiToolDefinition[] {
    return this.offered(turn).map((tool) => ({
      name: tool.name,
      description: turn && tool.describeFor ? tool.describeFor(turn) : tool.description,
      parametersSchema:
        turn && tool.parametersSchemaFor ? tool.parametersSchemaFor(turn) : tool.parametersSchema,
    }))
  }

  /**
   * System-prompt lines from the tools offered on this turn that
   * declare a `promptHint` (K085), in registration order.
   */
  promptHints(turn: AssistantToolTurn): string[] {
    return this.offered(turn).flatMap((tool) => (tool.promptHint ? [tool.promptHint(turn)] : []))
  }

  /**
   * Tools offered on this turn. Tools with a `promptHint` (used on the
   * model's own initiative, like a reaction) come first: measured on the
   * live chat model, a reaction tool listed last among ~58 tools was
   * never called, and listed first it was called every time (K085).
   */
  private offered(turn?: AssistantToolTurn): AssistantTool[] {
    const available = this.list().filter(
      (tool) => !tool.isAvailable || (turn !== undefined && tool.isAvailable(turn))
    )
    return [
      ...available.filter((tool) => tool.promptHint),
      ...available.filter((tool) => !tool.promptHint),
    ]
  }
}
