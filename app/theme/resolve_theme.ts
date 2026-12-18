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
  type Motion,
  type PresetName,
  type Scheme,
  type Theme,
  type ThemeAccent,
  type ThemeBrand,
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

function pickAccent(value: unknown, fallback: ThemeAccent): ThemeAccent {
  if (value === 'custom') {
    return 'custom'
  }
  return typeof value === 'string' && value in accents ? (value as Accent) : fallback
}

function pickPreset(value: unknown, fallback: PresetName): PresetName {
  return typeof value === 'string' && value in presets ? (value as PresetName) : fallback
}

function pickGlass(value: unknown, fallback: Glass): Glass {
  return value === 'reduced' ? 'reduced' : value === 'on' ? 'on' : fallback
}

function pickMotion(value: unknown, fallback: Motion = 'on'): Motion {
  return value === 'reduced' ? 'reduced' : value === 'on' ? 'on' : fallback
}

function pickDensity(value: unknown, fallback: Density): Density {
  return value === 'compact' || value === 'comfortable' || value === 'spacious' ? value : fallback
}

function pickFont(value: unknown, fallback: FontName): FontName {
  return typeof value === 'string' && value in fonts ? (value as FontName) : fallback
}

export interface ResolvedTheme {
  /** The theme with the cookie mode applied; every other knob from the source. */
  theme: Theme
  mode: Mode
  scheme: Scheme
  accent: ThemeAccent
  preset: PresetName
  glass: Glass
  motion: Motion
  radius: number
  density: Density
  spacingDensity: number
  font: FontName
  appFont: string
  brand: ThemeBrand | null
}

export interface ThemeHtmlAttributes {
  'data-mode': Mode
  'data-scheme': Scheme
  'data-accent': ThemeAccent
  'data-glass': Glass
  'data-motion': Motion
}

export interface ResolveThemeResult {
  theme: ResolvedTheme
  attributes: ThemeHtmlAttributes
  variables: Record<string, string>
  /** Inline `style` value for `<html>` (tokens.md section 1.5). */
  style: string
}

/**
 * Resolves the merged three-layer source theme for the next render,
 * server-side (UI-11..13). `ThemeService.resolve` merges code defaults,
 * the admin `instance_settings.theme` layer and the signed-in user's
 * `user_preferences` (or the guest cookie mode) into the `source` theme
 * and feeds it here; this function stays the single place that turns a
 * source theme into `<html>` attributes and inline CSS variables.
 *
 * `custom` (admin knobs) overrides the preset's radius/density/font.
 * A `brand` pair (admin custom accent or avatar-derived accent) is
 * emitted as `--brand-light`/`--brand-dark` so CSS `color-mix()`
 * derivatives follow it (UI-15, UI-16). Semantic status tokens are
 * never emitted here, so they stay invariant across accents (THM-02).
 *
 * With `system`, the server sets `data-mode="system"` and `data-scheme`
 * to `light`; the inline script in the layout corrects the scheme from
 * `prefers-color-scheme` before any CSS loads, so first paint is right.
 */
export function resolveTheme(mode?: unknown, source: Theme = themeDefaults): ResolveThemeResult {
  const resolvedMode = normalizeThemeMode(mode, source.mode)
  const presetName = pickPreset(source.preset, themeDefaults.preset)
  const preset = presets[presetName]
  const custom = source.custom ?? null
  const brand: ThemeBrand | null =
    source.brand && typeof source.brand.light === 'string' && typeof source.brand.dark === 'string'
      ? source.brand
      : null
  const accent: ThemeAccent = brand ? 'custom' : pickAccent(source.accent, themeDefaults.accent)
  const glass = pickGlass(source.glass, themeDefaults.glass)
  const motion = pickMotion(source.motion)
  const radius =
    custom && typeof custom.radius === 'number' && Number.isFinite(custom.radius)
      ? Math.min(1.5, Math.max(0, custom.radius))
      : preset.radius
  const density = pickDensity(custom?.density, preset.density)
  const font: FontName = pickFont(custom?.font, preset.font)
  const appFont = fonts[font]
  const scheme: Scheme = resolvedMode === 'dark' ? 'dark' : 'light'
  const spacingDensity = spacingDensities[density]

  const theme: ResolvedTheme = {
    theme: {
      accent,
      preset: presetName,
      glass,
      mode: resolvedMode,
      motion,
      custom: custom ?? null,
      brand,
    },
    mode: resolvedMode,
    scheme,
    accent,
    preset: presetName,
    glass,
    motion,
    radius,
    density,
    spacingDensity,
    font,
    appFont,
    brand,
  }

  const variables: Record<string, string> = {
    '--radius-density': String(radius),
    '--spacing-density': String(spacingDensity),
    '--app-font': appFont.replaceAll('"', "'"),
  }
  if (brand) {
    variables['--brand-light'] = brand.light
    variables['--brand-dark'] = brand.dark
  }

  return {
    theme,
    attributes: {
      'data-mode': resolvedMode,
      'data-scheme': scheme,
      'data-accent': accent,
      'data-glass': glass,
      'data-motion': motion,
    },
    variables,
    style: Object.entries(variables)
      .map(([name, value]) => `${name}:${value}`)
      .join('; '),
  }
}
