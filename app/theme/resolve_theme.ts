import {
  accents,
  fonts,
  presets,
  themeDefaults,
  type Accent,
  type Density,
  type FontName,
  type Glass,
  type Mode,
  type PresetName,
  type Scheme,
  type Theme,
} from '#theme/defaults'

/**
 * The `app_theme` cookie carries the visitor's mode (THM-06): `light`,
 * `dark` or `system` (the default). Anything else is treated as missing.
 */
export function normalizeThemeMode(value: unknown, fallback: Mode = themeDefaults.mode): Mode {
  return value === 'light' || value === 'dark' || value === 'system' ? value : fallback
}

const spacingDensities: Record<Density, number> = {
  compact: 0.875,
  comfortable: 1,
  spacious: 1.125,
}

function pickAccent(value: unknown, fallback: Accent): Accent {
  return typeof value === 'string' && value in accents ? (value as Accent) : fallback
}

function pickPreset(value: unknown, fallback: PresetName): PresetName {
  return typeof value === 'string' && value in presets ? (value as PresetName) : fallback
}

function pickGlass(value: unknown, fallback: Glass): Glass {
  return value === 'reduced' ? 'reduced' : value === 'on' ? 'on' : fallback
}

export interface ResolvedTheme {
  /** The theme with the cookie mode applied; every other knob from the source. */
  theme: Theme
  mode: Mode
  scheme: Scheme
  accent: Accent
  preset: PresetName
  glass: Glass
  radius: number
  density: Density
  spacingDensity: number
  font: FontName
  appFont: string
}

export interface ThemeHtmlAttributes {
  'data-mode': Mode
  'data-scheme': Scheme
  'data-accent': Accent
  'data-glass': Glass
}

export interface ResolveThemeResult {
  theme: ResolvedTheme
  attributes: ThemeHtmlAttributes
  variables: Record<string, string>
  /** Inline `style` value for `<html>` (tokens.md section 1.5). */
  style: string
}

/**
 * Resolves the theme for the next render, server-side (UI-11..13).
 *
 * For now the only layer is `themeDefaults` (plus the mode from the
 * `app_theme` cookie). R17 adds the admin (`instance_settings`) and user
 * (`user_preferences`) layers here, inside this function only.
 *
 * With `system`, the server sets `data-mode="system"` and `data-scheme`
 * to `light`; the inline script in the layout corrects the scheme from
 * `prefers-color-scheme` before any CSS loads, so first paint is right.
 */
export function resolveTheme(mode?: unknown, source: Theme = themeDefaults): ResolveThemeResult {
  const resolvedMode = normalizeThemeMode(mode, source.mode)
  const accent = pickAccent(source.accent, themeDefaults.accent)
  const presetName = pickPreset(source.preset, themeDefaults.preset)
  const glass = pickGlass(source.glass, themeDefaults.glass)
  const preset = presets[presetName]
  const font: FontName = preset.font
  const appFont = fonts[font]
  const scheme: Scheme = resolvedMode === 'dark' ? 'dark' : 'light'
  const spacingDensity = spacingDensities[preset.density]

  const theme: ResolvedTheme = {
    theme: { accent, preset: presetName, glass, mode: resolvedMode },
    mode: resolvedMode,
    scheme,
    accent,
    preset: presetName,
    glass,
    radius: preset.radius,
    density: preset.density,
    spacingDensity,
    font,
    appFont,
  }

  const variables: Record<string, string> = {
    '--radius-density': String(preset.radius),
    '--spacing-density': String(spacingDensity),
    '--app-font': appFont.replaceAll('"', "'"),
  }

  return {
    theme,
    attributes: {
      'data-mode': resolvedMode,
      'data-scheme': scheme,
      'data-accent': accent,
      'data-glass': glass,
    },
    variables,
    style: Object.entries(variables)
      .map(([name, value]) => `${name}:${value}`)
      .join('; '),
  }
}
