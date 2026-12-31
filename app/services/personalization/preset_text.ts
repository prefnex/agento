import type { AssistantPresetRecord } from '#services/personalization/personalization_service'

/** A preset's own words, in the user's language when it has them. */
export function presetText(
  preset: AssistantPresetRecord | undefined,
  locale: string
): { label: string | null; instructions: string | null } {
  if (!preset) {
    return { label: null, instructions: null }
  }
  let label: string | null = null
  if (typeof preset.label === 'string') {
    label = preset.label.trim() !== '' ? preset.label.trim() : null
  } else if (typeof preset.label === 'object' && preset.label !== null) {
    const record = preset.label as Record<string, unknown>
    const localized =
      typeof record[locale] === 'string' && record[locale].trim() !== ''
        ? record[locale].trim()
        : null
    const english =
      typeof record.en === 'string' && record.en.trim() !== '' ? record.en.trim() : null
    label = localized ?? english
    if (label === null) {
      for (const value of Object.values(record)) {
        if (typeof value === 'string' && value.trim() !== '') {
          label = value.trim()
          break
        }
      }
    }
  }
  const instructions =
    typeof preset.instructions === 'string' && preset.instructions.trim() !== ''
      ? preset.instructions
      : null
  return { label, instructions }
}
