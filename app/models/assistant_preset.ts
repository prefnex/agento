import { AssistantPresetSchema } from '#database/schema'

export type AssistantPresetKind = 'personality' | 'style'

export interface AssistantPresetLabel {
  ar: string
  en: string
}

export default class AssistantPreset extends AssistantPresetSchema {}
