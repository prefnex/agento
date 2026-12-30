import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import {
  LOAD_TOOLS_TOOL_NAME,
  TOOL_CATEGORY_CATALOG,
  type AssistantTool,
  type AssistantToolContext,
  type AssistantToolTurn,
  type ToolCategoryId,
} from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'

const ALL_CATEGORY_IDS = TOOL_CATEGORY_CATALOG.map((entry) => entry.id) as [
  ToolCategoryId,
  ...ToolCategoryId[],
]

const defaultLoadToolsValidator = vine.create({
  categories: vine
    .array(vine.enum(ALL_CATEGORY_IDS))
    .minLength(1)
    .maxLength(ALL_CATEGORY_IDS.length),
})

const emptyAvailableCategoriesValidator = vine.create({
  categories: vine.array(vine.string()).minLength(1).maxLength(0),
})

export interface LoadToolsDeps {
  registry: AssistantToolRegistry
}

export type LoadToolsDepsResolver = () => Promise<LoadToolsDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveLoadToolsDepsFromContainer(): Promise<LoadToolsDeps> {
  return { registry: await app.container.make(AssistantToolRegistry) }
}

/**
 * `load_tools` meta-tool (K086, AG-19): lets the chat model request
 * full tool schemas for one or more categories on demand instead of
 * receiving every tool schema on every turn. Non-sensitive and inline;
 * exempt from category assignment. The run loop intercepts successful
 * calls to add the validated categories to the turn's loaded set,
 * while still recording the call as a normal tool step counted under
 * turn limits (AG-16).
 */
export class LoadToolsTool implements AssistantTool {
  name = LOAD_TOOLS_TOOL_NAME
  description =
    'Load full tool schemas for one or more tool categories so you can call those tools in this turn.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      categories: {
        type: 'array',
        items: {
          type: 'string',
          enum: [...ALL_CATEGORY_IDS],
        },
        minItems: 1,
        description: 'One or more category ids from the available categories listed above.',
      },
    },
    required: ['categories'],
    additionalProperties: false,
  }
  parametersValidator = defaultLoadToolsValidator

  constructor(private resolveDeps: LoadToolsDepsResolver = resolveLoadToolsDepsFromContainer) {}

  describeFor(turn: AssistantToolTurn): string {
    const categories = turn.availableCategories ?? []
    if (categories.length === 0) {
      return `${this.description} No additional tool categories are currently available on this turn.`
    }
    const lines = categories.map((category) => {
      const tools = category.tools.map((tool) => `${tool.name} (${tool.summary})`).join(', ')
      return `${category.id} — ${category.purpose}: ${tools}`
    })
    return `${this.description}\nAvailable categories:\n${lines.join('\n')}`
  }

  parametersSchemaFor(turn: AssistantToolTurn): Record<string, unknown> {
    const availableIds = (turn.availableCategories ?? []).map((category) => category.id)
    return {
      ...this.parametersSchema,
      properties: {
        categories: {
          type: 'array',
          items: {
            type: 'string',
            enum: availableIds,
          },
          minItems: 1,
          description: 'One or more category ids from the available categories listed above.',
        },
      },
    }
  }

  parametersValidatorFor(turn: AssistantToolTurn) {
    const availableIds = (turn.availableCategories ?? []).map((category) => category.id)
    if (availableIds.length === 0) {
      return emptyAvailableCategoriesValidator
    }
    return vine.create({
      categories: vine
        .array(vine.enum(availableIds as [ToolCategoryId, ...ToolCategoryId[]]))
        .minLength(1)
        .maxLength(ALL_CATEGORY_IDS.length),
    })
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { registry } = await this.resolveDeps()
    const available = registry.availableCategories({
      channel: ctx.channel ?? null,
      screenControl: ctx.screenControl,
    })
    const byId = new Map(available.map((category) => [category.id, category]))

    const raw = Array.isArray(args.categories) ? args.categories : []
    const loadedCategories: ToolCategoryId[] = []
    const seen = new Set<string>()
    const tools: Array<{ name: string; category: ToolCategoryId; summary: string }> = []

    for (const entry of raw) {
      if (typeof entry !== 'string' || seen.has(entry)) {
        continue
      }
      const category = byId.get(entry as ToolCategoryId)
      if (!category) {
        continue
      }
      seen.add(entry)
      loadedCategories.push(category.id)
      for (const tool of category.tools) {
        tools.push({ name: tool.name, category: category.id, summary: tool.summary })
      }
    }

    return {
      outcome: 'loaded',
      categories: loadedCategories,
      tools,
    }
  }
}
