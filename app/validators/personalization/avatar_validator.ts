import vine from '@vinejs/vine'
import { isValidAvatarPreset, serializeAvatarPreset } from '#theme/avatar_parts'

/**
 * Avatar preset field (ACC-28): the serialized part selections are
 * validated strictly against the allowed part ids — an invalid id is
 * rejected, never silently stored. Valid submissions are normalized to
 * the canonical serialization; the empty string (unset, the K024
 * sentinel) stays empty.
 */
const avatarPresetRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value === 'string' && value.trim() === '') {
      return value
    }
    if (!isValidAvatarPreset(value)) {
      field.report('The {{ field }} field must be a valid avatar preset.', 'avatarPreset', field)
    }
    return value
  },
  { name: 'avatarPreset' }
)

export const avatarPresetField = () =>
  vine
    .string()
    .trim()
    .maxLength(512)
    .use(avatarPresetRule())
    .nullable()
    .optional()
    .transform((value) => {
      if (value === undefined) {
        return value
      }
      if (!value) {
        return ''
      }
      return serializeAvatarPreset(JSON.parse(value) as Record<string, string>)
    })
