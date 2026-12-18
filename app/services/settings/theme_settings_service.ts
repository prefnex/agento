import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import CustomAccentContrastException from '#exceptions/appearance/custom_accent_contrast_exception'
import { adminThemeValidator } from '#validators/appearance/theme_validators'
import {
  accentNames,
  densityNames,
  fontNames,
  presetNames,
  type Accent,
  type Density,
  type FontName,
  type Glass,
  type Mode,
  type PresetName,
  type ThemeAccent,
} from '#theme/defaults'
import { checkAccentContrast, isHexColor, normalizeHexColor } from '#theme/contrast'

const THEME_SETTING_KEY = 'theme'

export interface InstanceThemeDefault {
  accent: ThemeAccent
  preset: PresetName
  glass: Glass
  mode: Mode
}

export interface InstanceThemeCustom {
  radius: number
  density: Density
  font: FontName
}

export interface InstanceThemeSettings {
  default: InstanceThemeDefault
  custom: InstanceThemeCustom | null
  customAccent: { light: string; dark: string } | null
  allow: {
    userChoice: boolean
    accents: string[]
    presets: PresetName[]
  }
}

export type AdminThemeInput = {
  default: InstanceThemeDefault
  custom?: InstanceThemeCustom | null
  customAccent?: { light: string; dark: string } | null
  allow: InstanceThemeSettings['allow']
}

const DEFAULT_INSTANCE_THEME: InstanceThemeSettings = {
  default: { accent: 'blue', preset: 'soft', glass: 'on', mode: 'system' },
  custom: null,
  customAccent: null,
  allow: {
    userChoice: true,
    accents: [...accentNames, 'from_avatar'],
    presets: [...presetNames],
  },
}

function recordOf(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
}

function pickAccent(value: unknown, fallback: ThemeAccent): ThemeAccent {
  if (value === 'custom') {
    return 'custom'
  }
  return typeof value === 'string' && (accentNames as string[]).includes(value)
    ? (value as Accent)
    : fallback
}

function pickPreset(value: unknown, fallback: PresetName): PresetName {
  return typeof value === 'string' && (presetNames as string[]).includes(value)
    ? (value as PresetName)
    : fallback
}

function normalizeCustom(raw: unknown): InstanceThemeCustom | null {
  const value = recordOf(raw)
  if (!value) {
    return null
  }
  const radius = value.radius
  return {
    radius:
      typeof radius === 'number' && Number.isFinite(radius)
        ? Math.min(1.5, Math.max(0, radius))
        : 1,
    density: (densityNames as string[]).includes(value.density as string)
      ? (value.density as Density)
      : 'comfortable',
    font: (fontNames as string[]).includes(value.font as string)
      ? (value.font as FontName)
      : 'plex',
  }
}

function normalizeCustomAccent(raw: unknown): { light: string; dark: string } | null {
  const value = recordOf(raw)
  if (!value || !isHexColor(value.light) || !isHexColor(value.dark)) {
    return null
  }
  return {
    light: normalizeHexColor(value.light as string),
    dark: normalizeHexColor(value.dark as string),
  }
}

function normalizeAllow(raw: unknown): InstanceThemeSettings['allow'] {
  const value = recordOf(raw)
  const accents = Array.isArray(value?.accents)
    ? value.accents.filter(
        (accent): accent is string =>
          typeof accent === 'string' &&
          ((accentNames as string[]).includes(accent) || accent === 'from_avatar')
      )
    : DEFAULT_INSTANCE_THEME.allow.accents
  const presets = Array.isArray(value?.presets)
    ? value.presets.filter(
        (preset): preset is PresetName =>
          typeof preset === 'string' && (presetNames as string[]).includes(preset)
      )
    : DEFAULT_INSTANCE_THEME.allow.presets
  return {
    userChoice: typeof value?.userChoice === 'boolean' ? value.userChoice : true,
    accents: [...new Set(accents)],
    presets: [...new Set(presets)],
  }
}

/**
 * Normalizes a stored `instance_settings.theme` value (tokens.md
 * section 1.2) with per-field fallback to the code defaults, mirroring
 * the other settings services so a corrupt or partial row can never
 * break rendering.
 */
export function normalizeInstanceTheme(raw: unknown): InstanceThemeSettings {
  const value = recordOf(raw) ?? {}
  const defaults = recordOf(value.default) ?? {}
  return {
    default: {
      accent: pickAccent(defaults.accent, DEFAULT_INSTANCE_THEME.default.accent),
      preset: pickPreset(defaults.preset, DEFAULT_INSTANCE_THEME.default.preset),
      glass: defaults.glass === 'reduced' ? 'reduced' : 'on',
      mode:
        defaults.mode === 'light' || defaults.mode === 'dark' || defaults.mode === 'system'
          ? defaults.mode
          : DEFAULT_INSTANCE_THEME.default.mode,
    },
    custom: normalizeCustom(value.custom),
    customAccent: normalizeCustomAccent(value.customAccent),
    allow: normalizeAllow(value.allow),
  }
}

/**
 * Instance-level theme settings (THM-03, THM-04, THM-09): the admin
 * default layer of the three-layer engine plus the user-choice allow
 * lists. Lives in the settings module because it owns the
 * `instance_settings` row (ARC-31); `ThemeService` (appearance) merges
 * this layer with the user layer and feeds `resolveTheme`.
 *
 * Deliberately NOT cached: theme resolution reads it fresh on every
 * request so an admin change applies on the very next paint (UI-13).
 */
@inject()
export default class ThemeSettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async getSettings(trx?: TransactionClientContract): Promise<InstanceThemeSettings> {
    const row = await this.instanceSettingRepository.findByKey(THEME_SETTING_KEY, trx)
    return normalizeInstanceTheme(row?.value)
  }

  async save(
    actor: Actor,
    input: AdminThemeInput,
    trx?: TransactionClientContract
  ): Promise<InstanceThemeSettings> {
    const validated = await adminThemeValidator.validate(input)
    const current = await this.getSettings(trx)

    const customAccent =
      validated.customAccent === undefined
        ? current.customAccent
        : validated.customAccent
          ? {
              light: normalizeHexColor(validated.customAccent.light),
              dark: normalizeHexColor(validated.customAccent.dark),
            }
          : null

    const custom = validated.custom === undefined ? current.custom : (validated.custom ?? null)

    // THM-09 / UI-15: a custom accent must keep >= 4.5:1 text contrast
    // against the --on-brand token in BOTH schemes.
    if (customAccent) {
      const contrast = checkAccentContrast(customAccent.light, customAccent.dark)
      if (!contrast.ok) {
        throw new CustomAccentContrastException(contrast.reasons)
      }
    }
    if (validated.default.accent === 'custom' && !customAccent) {
      throw new CustomAccentContrastException(['invalid_color'])
    }

    const value: InstanceThemeSettings = {
      default: {
        accent: validated.default.accent,
        preset: validated.default.preset,
        glass: validated.default.glass,
        mode: validated.default.mode,
      },
      custom,
      customAccent,
      allow: {
        userChoice: validated.allow.userChoice,
        accents: [...validated.allow.accents],
        presets: [...validated.allow.presets],
      },
    }

    const write = async (client: TransactionClientContract) => {
      await this.instanceSettingRepository.upsert(
        {
          key: THEME_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted: null,
        },
        client
      )
      await this.activityService.append(
        actor,
        {
          action: 'settings.theme_updated',
          params: {
            accent: value.default.accent,
            preset: value.default.preset,
            userChoice: value.allow.userChoice,
          },
          decisionSource: 'user',
          result: 'success',
        },
        client
      )
    }

    if (trx) {
      await write(trx)
    } else {
      await db.transaction(write)
    }

    return value
  }
}
