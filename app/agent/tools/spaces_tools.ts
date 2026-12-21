import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import SpaceService, {
  SPACE_DESCRIPTION_MAX_LENGTH,
  SPACE_NAME_MAX_LENGTH,
} from '#services/spaces/space_service'
import { SPACE_ITEM_TYPES } from '#models/space_item'
import type Space from '#models/space'
import type { Actor } from '#services/actor'
import SpaceCapExceededException from '#exceptions/spaces/space_cap_exceeded_exception'
import SpaceNotFoundException from '#exceptions/spaces/space_not_found_exception'
import InvalidSpaceRequestException from '#exceptions/spaces/invalid_space_request_exception'

export interface SpaceToolDeps {
  spaces: SpaceService
}

export type SpaceToolDepsResolver = () => Promise<SpaceToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveSpaceToolDepsFromContainer(): Promise<SpaceToolDeps> {
  return { spaces: await app.container.make(SpaceService) }
}

function actorFor(ctx: AssistantToolContext): Actor {
  return { userId: ctx.userId, via: 'channel' }
}

/**
 * Typed refusals the model relays honestly (K070): the SPC-06 cap
 * reads `over_cap` like the task tools; a malformed request or an
 * item that is not the owner's (OVR-24, via K069's `addItem`)
 * refuses with its reason and nothing persisted.
 */
function invalidSpaceOutcome(error: unknown): Record<string, unknown> | null {
  if (error instanceof SpaceCapExceededException) {
    return { outcome: 'over_cap', limit: error.limit, actual: error.actual }
  }
  if (error instanceof SpaceNotFoundException) {
    return { outcome: 'space_not_found' }
  }
  if (error instanceof InvalidSpaceRequestException) {
    if (error.reason === 'item_not_found') {
      return { outcome: 'item_not_found', reason: error.reason }
    }
    return {
      outcome: 'invalid',
      reason: error.reason,
      // Honest failure: the model asks the user to clarify; nothing
      // was persisted.
      instruction: 'ask_user_to_clarify',
    }
  }
  return null
}

function spaceSummary(space: Space): Record<string, unknown> {
  return { spaceId: space.id, name: space.name, description: space.description }
}

/**
 * `create_space` (K070, SPC-01 chat path): the model turns "اعمل
 * مساحة لرحلة دهب" into a name (+ optional description) and the
 * space is created inline as the conversation owner — organizing
 * own data only, so non-sensitive. Beyond the plan cap the typed
 * refusal surfaces instead (SPC-06).
 */
export class CreateSpaceTool implements AssistantTool {
  name = 'create_space'
  category = 'spaces' as const
  summary = 'Create a named space for grouping items'
  description =
    'Create a new space (a named grouping) for the user, optionally with a description of what belongs in it. Use when the user asks to create a space or start grouping things together.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      description: { type: 'string' },
    },
    required: ['name'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    name: vine.string().trim().minLength(1).maxLength(SPACE_NAME_MAX_LENGTH),
    description: vine
      .string()
      .trim()
      .minLength(1)
      .maxLength(SPACE_DESCRIPTION_MAX_LENGTH)
      .optional(),
  })

  constructor(private resolveDeps: SpaceToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { spaces } = await this.resolveDeps()
    try {
      const space = await spaces.create(actorFor(ctx), {
        name: args.name as string,
        description: args.description as string | undefined,
      })
      return { outcome: 'created', ...spaceSummary(space) }
    } catch (error) {
      const mapped = invalidSpaceOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/**
 * `add_item_to_space` (K070, SPC-02 chat half): resolves the space
 * by exact name among the actor's own spaces. An unknown or
 * ambiguous name (two spaces sharing a name) refuses typed so the
 * model can ask which one; item ownership and idempotency come
 * from K069's `addItem` (OVR-24). Non-sensitive inline.
 */
export class AddItemToSpaceTool implements AssistantTool {
  name = 'add_item_to_space'
  category = 'spaces' as const
  summary = 'Add an existing item to a space'
  description =
    "Add an existing item (a conversation, vault file, task, goal, reminder or monitor) to one of the user's spaces, named by its exact space name. itemId is the item's id (from a listing tool). Refuses when no space has that exact name or several do."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      spaceName: { type: 'string' },
      itemType: { type: 'string', enum: [...SPACE_ITEM_TYPES] },
      itemId: { type: 'string' },
    },
    required: ['spaceName', 'itemType', 'itemId'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    spaceName: vine.string().trim().minLength(1).maxLength(SPACE_NAME_MAX_LENGTH),
    itemType: vine.enum(SPACE_ITEM_TYPES),
    itemId: vine.string().trim().uuid(),
  })

  constructor(private resolveDeps: SpaceToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { spaces } = await this.resolveDeps()
    const actor = actorFor(ctx)
    const spaceName = (args.spaceName as string).trim()
    const views = await spaces.listSpaceViews(ctx.userId)
    const matches = views.filter((view) => view.space.name === spaceName)
    if (matches.length === 0) {
      return { outcome: 'space_not_found', spaceName }
    }
    if (matches.length > 1) {
      return {
        outcome: 'ambiguous_space_name',
        spaceName,
        matches: matches.length,
        spaceIds: matches.map((view) => view.space.id),
        instruction: 'ask_user_which_space',
      }
    }
    const space = matches[0].space
    const itemType = args.itemType as string
    const itemId = args.itemId as string
    try {
      const { inserted } = await spaces.addItem(actor, space.id, { itemType, itemId })
      return {
        outcome: inserted ? 'added' : 'already_added',
        spaceId: space.id,
        spaceName: space.name,
        itemType,
        itemId,
      }
    } catch (error) {
      const mapped = invalidSpaceOutcome(error)
      if (mapped) {
        return mapped
      }
      throw error
    }
  }
}

/** Every K070 space tool, registered in the AI provider (AG-02). */
export function createSpaceTools(resolveDeps: SpaceToolDepsResolver): AssistantTool[] {
  return [new CreateSpaceTool(resolveDeps), new AddItemToSpaceTool(resolveDeps)]
}
