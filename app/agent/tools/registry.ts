import type { AiToolDefinition } from '#contracts/ai_gateway'
import type { AssistantTool } from '#contracts/assistant_tool'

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

  /** Gateway definitions (JSON Schema form) for one model call. */
  definitions(): AiToolDefinition[] {
    return this.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersSchema: tool.parametersSchema,
    }))
  }
}
