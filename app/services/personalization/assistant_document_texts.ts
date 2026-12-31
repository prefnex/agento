import i18nManager from '@adonisjs/i18n/services/main'
import type {
  AssistantPresetRecord,
  AssistantProfileRecord,
} from '#services/personalization/personalization_service'
import type {
  AssistantDocumentKind,
  AssistantDocumentTexts,
} from '#services/personalization/assistant_document_kinds'
import { presetText } from '#services/personalization/preset_text'

/**
 * What a user's SOUL and STYLE say now (ACC-45): their own text, or the one
 * made from the presets and the free description while they have none. The
 * prompt and the screens read the same text from here.
 */
export function assistantDocumentTexts(
  stored: Partial<AssistantDocumentTexts>,
  profile: Pick<
    AssistantProfileRecord,
    'personalityPresetId' | 'stylePresetId' | 'customDescription'
  >,
  presets: readonly AssistantPresetRecord[],
  locale: string
): AssistantDocumentTexts {
  const i18n = i18nManager.locale(locale)
  const chosen = (id: string | null) =>
    presetText(
      presets.find((preset) => preset.id === id),
      locale
    )
  const starting = (kind: AssistantDocumentKind, id: string | null, more = '') => {
    const { label, instructions } = chosen(id)
    return [
      label && i18n.t(`common.assistant.documents.${kind}.preset`, { label }),
      instructions,
      more.trim(),
      i18n.t(`common.assistant.documents.${kind}.start`),
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  return {
    soul: stored.soul ?? starting('soul', profile.personalityPresetId),
    style: stored.style ?? starting('style', profile.stylePresetId, profile.customDescription),
  }
}
