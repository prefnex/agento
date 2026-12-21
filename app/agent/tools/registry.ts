import type { AiToolDefinition } from '#contracts/ai_gateway'
import {
  DEFAULT_PINNED_TOOLS,
  LOAD_TOOLS_TOOL_NAME,
  TOOL_CATEGORY_CATALOG,
  isKnownToolCategory,
  isToolCategoryExempt,
  type AssistantTool,
  type AssistantToolTurn,
  type AvailableCategoryTool,
  type AvailableToolCategory,
  type ToolCategoryId,
} from '#contracts/assistant_tool'

/**
 * The assistant tool registry (K039, AG-02, K086 AG-19): collects the
 * tool modules defined in code. Registration is explicit (a module
 * registers its tools at composition time), so nothing runs that was
 * not deliberately listed here. Every non-proactive, non-meta tool
 * must declare a known category from {@link TOOL_CATEGORY_CATALOG}.
 */
export default class AssistantToolRegistry {
  private tools = new Map<string, AssistantTool>()

  register(tool: AssistantTool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Assistant tool "${tool.name}" is already registered`)
    }
    const exempt = isToolCategoryExempt(tool)
    if (!exempt) {
      if (!tool.category || !isKnownToolCategory(tool.category)) {
        throw new Error(
          `Assistant tool "${tool.name}" must declare a known category from TOOL_CATEGORY_CATALOG`
        )
      }
    } else if (tool.category !== undefined && !isKnownToolCategory(tool.category)) {
      throw new Error(
        `Assistant tool "${tool.name}" declared unknown category "${String(tool.category)}"`
      )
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
   * Categories that have at least one available categorized tool on
   * this turn (K086), in catalog order with tools in registration
   * order. Without a turn, tools declaring `isAvailable` are excluded.
   */
  availableCategories(turn?: AssistantToolTurn): AvailableToolCategory[] {
    const grouped = new Map<ToolCategoryId, AvailableCategoryTool[]>()
    for (const tool of this.availableFor(turn)) {
      if (isToolCategoryExempt(tool) || !tool.category) {
        continue
      }
      const list = grouped.get(tool.category) ?? []
      list.push({
        name: tool.name,
        summary: tool.summary ?? tool.description,
      })
      grouped.set(tool.category, list)
    }

    const categories: AvailableToolCategory[] = []
    for (const entry of TOOL_CATEGORY_CATALOG) {
      const tools = grouped.get(entry.id)
      if (tools && tools.length > 0) {
        categories.push({ id: entry.id, purpose: entry.purpose, tools })
      }
    }
    return categories
  }

  /**
   * Gateway definitions (JSON Schema form) for one model call (K085,
   * K086). Returned in exact order:
   * (a) proactive `promptHint` tools that are available (K085),
   * (b) pinned tools (names passed in, defaulting to
   *     {@link DEFAULT_PINNED_TOOLS}) that are available,
   * (c) the `load_tools` meta-tool with its dynamic description of
   *     available categories,
   * (d) available tools whose category is in `loaded`, in registration
   *     order (deduplicated against a–c).
   */
  definitions(
    turn?: AssistantToolTurn,
    loaded?: ReadonlySet<string> | readonly string[],
    pinned: readonly string[] = DEFAULT_PINNED_TOOLS
  ): AiToolDefinition[] {
    const available = this.availableFor(turn)
    const availableByName = new Map(available.map((tool) => [tool.name, tool]))
    const enrichedTurn: AssistantToolTurn | undefined = turn
      ? { ...turn, availableCategories: this.availableCategories(turn) }
      : undefined

    const ordered: AssistantTool[] = []
    const seen = new Set<string>()
    const add = (tool: AssistantTool | undefined) => {
      if (!tool || seen.has(tool.name)) {
        return
      }
      seen.add(tool.name)
      ordered.push(tool)
    }

    // (a) Proactive promptHint tools (K085 ordering preserved).
    for (const tool of available) {
      if (tool.promptHint) {
        add(tool)
      }
    }

    // (b) Pinned tools that are available on this turn (in pinned order).
    for (const name of pinned) {
      if (name === LOAD_TOOLS_TOOL_NAME) {
        continue
      }
      add(availableByName.get(name))
    }

    // (c) `load_tools` meta-tool.
    add(availableByName.get(LOAD_TOOLS_TOOL_NAME))

    // (d) Tools whose category is in `loaded`, in registration order.
    const loadedSet = loaded ? (loaded instanceof Set ? loaded : new Set(loaded)) : null
    if (loadedSet && loadedSet.size > 0) {
      for (const tool of available) {
        if (tool.category && loadedSet.has(tool.category)) {
          add(tool)
        }
      }
    }

    return ordered.map((tool) => ({
      name: tool.name,
      description:
        enrichedTurn && tool.describeFor ? tool.describeFor(enrichedTurn) : tool.description,
      parametersSchema:
        enrichedTurn && tool.parametersSchemaFor
          ? tool.parametersSchemaFor(enrichedTurn)
          : tool.parametersSchema,
    }))
  }

  /**
   * System-prompt lines from the tools offered on this turn that
   * declare a `promptHint` (K085), in registration order.
   */
  promptHints(turn: AssistantToolTurn): string[] {
    return this.availableFor(turn).flatMap((tool) =>
      tool.promptHint ? [tool.promptHint(turn)] : []
    )
  }

  private availableFor(turn?: AssistantToolTurn): AssistantTool[] {
    return this.list().filter(
      (tool) => !tool.isAvailable || (turn !== undefined && tool.isAvailable(turn))
    )
  }
}
