import { BaseTransformer } from '@adonisjs/core/transformers'

export interface AssistantPresetLabelResource {
  ar: string
  en: string
}

export interface AssistantPresetOptionResource {
  id: string
  label: AssistantPresetLabelResource
}

export interface AssistantProfileResource {
  assistantName: string
  personalityPresetId: string | null
  stylePresetId: string | null
  customDescription: string
  avatarPreset: string
  voice: string | null
  voices: string[]
  personalityPresets: AssistantPresetOptionResource[]
  stylePresets: AssistantPresetOptionResource[]
  allowCustomDescription: boolean
  maxCustomDescriptionLength: number
  locale: 'ar' | 'en'
}

export type AssistantPresetOptionData = {
  id: string
  label: string
}

export type AssistantProfileData = {
  profile: {
    assistantName: string
    personalityPresetId: string | null
    stylePresetId: string | null
    customDescription: string
    avatarPreset: string
    /** Null: the default voice. */
    voice: string | null
  }
  /** The voices to choose from. Empty when there is no choice. */
  voices: string[]
  personalityPresets: AssistantPresetOptionData[]
  stylePresets: AssistantPresetOptionData[]
  allowCustomDescription: boolean
  maxCustomDescriptionLength: number
}

/**
 * Serializes the assistant-settings screen props (WEB-20). Preset labels
 * are picked from the JSONB label by the active locale (ar/en, LNG-01).
 */
export default class AssistantProfileTransformer extends BaseTransformer<AssistantProfileResource> {
  toObject(): AssistantProfileData {
    return {
      profile: {
        assistantName: this.resource.assistantName,
        personalityPresetId: this.resource.personalityPresetId,
        stylePresetId: this.resource.stylePresetId,
        customDescription: this.resource.customDescription,
        avatarPreset: this.resource.avatarPreset,
        voice: this.resource.voice,
      },
      voices: this.resource.voices,
      personalityPresets: this.resource.personalityPresets.map((preset) => ({
        id: preset.id,
        label: this.localizedLabel(preset.label),
      })),
      stylePresets: this.resource.stylePresets.map((preset) => ({
        id: preset.id,
        label: this.localizedLabel(preset.label),
      })),
      allowCustomDescription: this.resource.allowCustomDescription,
      maxCustomDescriptionLength: this.resource.maxCustomDescriptionLength,
    }
  }

  private localizedLabel(label: AssistantPresetLabelResource): string {
    const localized = this.resource.locale === 'ar' ? label.ar : label.en
    return localized?.trim() ? localized : label.en?.trim() ? label.en : label.ar
  }
}
