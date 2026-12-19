import vine from '@vinejs/vine'
import { accentNames, densityNames, fontNames, presetNames } from '#theme/defaults'
import { isHexColor } from '#theme/contrast'

const hexColorRule = vine.createRule(
  (value, _options, field) => {
    if (!isHexColor(value)) {
      field.report('The {{ field }} field must be a valid hex color', 'hexColor', field)
    }
  },
  { name: 'hexColor' }
)

/**
 * Signed-in appearance patch (UI-14). Accent/preset *values* are enum
 * checked here; whether they are currently *allowed* by the instance
 * theme is a runtime decision made by `ThemeService` against the live
 * `instance_settings.theme` allow lists.
 */
export const updateUserAppearanceValidator = vine.create({
  themeMode: vine.enum(['light', 'dark', 'system'] as const).optional(),
  themeAccent: vine
    .enum([...accentNames, 'from_avatar'] as const)
    .nullable()
    .optional(),
  themePreset: vine.enum(presetNames).nullable().optional(),
  reduceTransparency: vine.boolean().optional(),
  reduceMotion: vine.boolean().optional(),
  // BG-03 quiet-hours window (K053): "HH:MM" local times or nulls for
  // the product default; editing rides this endpoint until the
  // notifications settings section lands.
  quietStart: vine
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .optional(),
  quietEnd: vine
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .optional(),
})

const customAccentField = () =>
  vine
    .object({
      light: vine.string().trim().use(hexColorRule()),
      dark: vine.string().trim().use(hexColorRule()),
    })
    .nullable()
    .optional()

/**
 * Admin instance-theme payload (tokens.md section 1.2 shape). Contrast
 * of `customAccent` is enforced in `ThemeSettingsService` so the
 * rejection carries structured reasons.
 */
export const adminThemeValidator = vine.create({
  default: vine.object({
    accent: vine.enum([...accentNames, 'custom'] as const),
    preset: vine.enum(presetNames),
    glass: vine.enum(['on', 'reduced'] as const),
    mode: vine.enum(['light', 'dark', 'system'] as const),
  }),
  custom: vine
    .object({
      radius: vine.number().min(0).max(1.5),
      density: vine.enum(densityNames),
      font: vine.enum(fontNames),
    })
    .nullable()
    .optional(),
  customAccent: customAccentField(),
  allow: vine.object({
    userChoice: vine.boolean(),
    accents: vine.array(vine.enum([...accentNames, 'from_avatar'] as const)),
    presets: vine.array(vine.enum(presetNames)),
  }),
})
