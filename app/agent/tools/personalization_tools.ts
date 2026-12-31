import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
  AvailableAssistantPreset,
} from '#contracts/assistant_tool'
import PersonalizationService, {
  type UpdateAssistantProfilePatch,
} from '#services/personalization/personalization_service'
import InvalidAssistantPresetException from '#exceptions/personalization/invalid_assistant_preset_exception'

export const UPDATE_ASSISTANT_PROFILE_TOOL_NAME = 'update_assistant_profile'

/**
 * Tool-local validator (K087): intentionally excludes `avatarPreset`
 * even though `PersonalizationService.updateProfile` accepts it — the
 * avatar is edited only on the dashboard, never from chat.
 */
const updateAssistantProfileToolValidator = vine.create({
  assistantName: vine.string().trim().minLength(1).maxLength(64).optional(),
  personalityPresetId: vine.string().trim().minLength(1).maxLength(64).nullable().optional(),
  stylePresetId: vine.string().trim().minLength(1).maxLength(64).nullable().optional(),
})

export interface PersonalizationToolDeps {
  personalization: PersonalizationService
}

export type PersonalizationToolDepsResolver = () => Promise<PersonalizationToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolvePersonalizationToolDepsFromContainer(): Promise<PersonalizationToolDeps> {
  return { personalization: await app.container.make(PersonalizationService) }
}

function formatPresetList(presets: readonly AvailableAssistantPreset[]): string {
  if (presets.length === 0) {
    return 'none'
  }
  return presets.map((preset) => `${preset.id} (${preset.label})`).join(', ')
}

/**
 * `update_assistant_profile` (K087, ACC-25): updates the user's
 * assistant personalization profile from chat (name, personality
 * preset, or style preset; its own words go to SOUL and STYLE). Non-sensitive and
 * inline (AG-02): modifies only the owner's own assistant profile.
 * Enabled presets arrive prefetched on {@link AssistantToolTurn} so
 * `describeFor` stays synchronous and reuses the turn's preset fetch.
 */
export class UpdateAssistantProfileTool implements AssistantTool {
  name = UPDATE_ASSISTANT_PROFILE_TOOL_NAME
  category = 'personalization' as const
  summary = 'Update the assistant name, or its personality or style preset'
  description =
    "Update the assistant's personalization profile when the user asks to rename the assistant, or to choose one of the presets below. A new personality preset starts SOUL.md again from it, and a new style preset STYLE.md; the old text stays among its versions. Pass only the fields to change; pass null to clear a preset. Changes take effect starting on the next turn."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      assistantName: {
        type: 'string',
        minLength: 1,
        maxLength: 64,
        description: 'New display name for the assistant.',
      },
      personalityPresetId: {
        type: ['string', 'null'],
        description:
          'ID of an enabled personality preset from the tool description, or null to clear.',
      },
      stylePresetId: {
        type: ['string', 'null'],
        description: 'ID of an enabled style preset from the tool description, or null to clear.',
      },
    },
    additionalProperties: false,
  }
  parametersValidator = updateAssistantProfileToolValidator

  constructor(
    private resolveDeps: PersonalizationToolDepsResolver = resolvePersonalizationToolDepsFromContainer
  ) {}

  /** Always offered: a name asked for in passing must not wait for `load_tools` (ACC-25). */
  promptHint(): string {
    return (
      `Your name belongs to the user, and you can change it yourself: when the user gives you a ` +
      `name, call ${this.name} at once, then answer with the new name. Never say that you ` +
      `can't change your name. A question about your name, or a message you are not sure you ` +
      `understood, is not such a request: change nothing then.`
    )
  }

  describeFor(turn: AssistantToolTurn): string {
    const presets = turn.availableAssistantPresets
    if (!presets) {
      return this.description
    }
    const personality = presets.filter((preset) => preset.kind === 'personality')
    const style = presets.filter((preset) => preset.kind === 'style')
    return (
      `${this.description}\n` +
      `Enabled personality presets: ${formatPresetList(personality)}\n` +
      `Enabled style presets: ${formatPresetList(style)}`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const patch: UpdateAssistantProfilePatch = {}
    if (args.assistantName !== undefined) {
      patch.assistantName = args.assistantName as string
    }
    if (args.personalityPresetId !== undefined) {
      patch.personalityPresetId = args.personalityPresetId as string | null
    }
    if (args.stylePresetId !== undefined) {
      patch.stylePresetId = args.stylePresetId as string | null
    }

    if (Object.keys(patch).length === 0) {
      return {
        outcome: 'error',
        reason: 'At least one profile field must be provided.',
      }
    }

    const { personalization } = await this.resolveDeps()
    const actor = { userId: ctx.userId, via: 'channel' as const }

    try {
      const saved = await personalization.updateProfile(actor, patch)
      return {
        outcome: 'updated',
        assistantName: saved.assistantName,
        personalityPresetId: saved.personalityPresetId,
        stylePresetId: saved.stylePresetId,
      }
    } catch (error) {
      if (error instanceof InvalidAssistantPresetException) {
        return { outcome: 'rejected', reason: error.message }
      }
      throw error
    }
  }
}
