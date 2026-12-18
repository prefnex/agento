import { fonts, presets, type Density, type FontName, type PresetName } from '#theme/defaults'
import { avatarPalettes, parseAvatarPreset, type AvatarPaletteColor } from '#theme/avatar_parts'
import { readableAvatarAccent } from '#theme/contrast'

export interface ThemePreviewCustom {
  radius: number
  density: Density
  font: FontName
}

export interface ThemePreviewInput {
  mode: 'light' | 'dark' | 'system'
  /** Preset accent name, `custom`, or `from_avatar`. */
  accent: string
  preset: PresetName
  reduceTransparency: boolean
  reduceMotion: boolean
  custom?: ThemePreviewCustom | null
  customAccent?: { light: string; dark: string } | null
  /** Serialized avatar preset used when `accent` is `from_avatar`. */
  avatarPreset?: string | null
  /** Accent to preview when the avatar color part is `accent` (K026-Q1=A). */
  fallbackAccent?: string
}

const spacingDensities: Record<Density, number> = {
  compact: 0.875,
  comfortable: 1,
  spacious: 1.125,
}

function isPresetName(value: string): value is PresetName {
  return value in presets
}

/**
 * Brand hexes for "From assistant avatar" (THM-11): the palette strong
 * stop adjusted per scheme to a WCAG-readable shade, or null when the
 * avatar color part is `accent` (no fixed hex exists).
 */
export function avatarAccentBrand(avatarPresetRaw: string | null | undefined) {
  const color = parseAvatarPreset(avatarPresetRaw).color
  if (color === 'accent') {
    return null
  }
  return readableAvatarAccent(avatarPalettes[color as AvatarPaletteColor])
}

function schemeForMode(mode: ThemePreviewInput['mode']): 'light' | 'dark' {
  if (mode === 'dark') {
    return 'dark'
  }
  if (mode === 'light') {
    return 'light'
  }
  if (typeof window === 'undefined') {
    return 'light'
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/**
 * Applies a theme state live to an element (the document root for the
 * user screen, the preview card element for the admin screen) by
 * writing the same `data-*` attributes and CSS variables the server
 * emits, before the debounced save completes (THM-07, UI-14).
 */
export function applyThemePreview(element: HTMLElement, input: ThemePreviewInput): void {
  const preset = isPresetName(input.preset) ? presets[input.preset] : presets.soft
  const radius = input.custom?.radius ?? preset.radius
  const density = input.custom?.density ?? preset.density
  const font = input.custom?.font ?? preset.font

  let accent = input.accent
  let brand: { light: string; dark: string } | null = null
  if (accent === 'from_avatar') {
    brand = avatarAccentBrand(input.avatarPreset)
    if (brand) {
      accent = 'custom'
    } else {
      accent =
        input.fallbackAccent && input.fallbackAccent !== 'custom' ? input.fallbackAccent : 'custom'
      if (accent === 'custom') {
        brand = input.customAccent ?? null
      }
    }
  } else if (accent === 'custom' && input.customAccent) {
    brand = input.customAccent
  }

  element.setAttribute('data-mode', input.mode)
  element.setAttribute('data-scheme', schemeForMode(input.mode))
  element.setAttribute('data-accent', accent)
  element.setAttribute('data-glass', input.reduceTransparency ? 'reduced' : 'on')
  element.setAttribute('data-motion', input.reduceMotion ? 'reduced' : 'on')
  element.style.setProperty('--radius-density', String(radius))
  element.style.setProperty('--spacing-density', String(spacingDensities[density]))
  element.style.setProperty('--app-font', fonts[font].replaceAll('"', "'"))
  if (brand) {
    element.style.setProperty('--brand-light', brand.light)
    element.style.setProperty('--brand-dark', brand.dark)
  } else if (accent !== 'custom') {
    element.style.removeProperty('--brand-light')
    element.style.removeProperty('--brand-dark')
  }
  // Custom accent without hexes: keep the server-rendered brand vars.
}

export function prefersReducedTransparency(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  )
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
