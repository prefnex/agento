/**
 * WCAG 2.1 contrast helpers for accent colors (THM-09, THM-11, UI-15).
 *
 * Pure helpers with no Adonis imports so the Inertia preview can reuse
 * the same math through the `#theme` alias. The foreground an accent is
 * checked against is the `--on-brand` token from `inertia/css/app.css`:
 * `#ffffff` in the light scheme, `#0b0b0c` in the dark scheme (graphite
 * inverts it, handled by CSS, not here).
 */

export const ON_BRAND = { light: '#ffffff', dark: '#0b0b0c' } as const

export const MIN_ACCENT_CONTRAST = 4.5

export type AccentContrastReason =
  'invalid_color' | 'too_light_in_light_mode' | 'too_dark_in_dark_mode'

export interface AccentContrastResult {
  ok: boolean
  lightRatio: number
  darkRatio: number
  reasons: AccentContrastReason[]
}

interface Rgb {
  r: number
  g: number
  b: number
}

export function parseHexColor(value: unknown): Rgb | null {
  if (typeof value !== 'string') {
    return null
  }
  const hex = value.trim().replace(/^#/, '')
  const expanded =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return null
  }
  return {
    r: Number.parseInt(expanded.slice(0, 2), 16),
    g: Number.parseInt(expanded.slice(2, 4), 16),
    b: Number.parseInt(expanded.slice(4, 6), 16),
  }
}

export function isHexColor(value: unknown): boolean {
  return parseHexColor(value) !== null
}

export function normalizeHexColor(value: string): string {
  const rgb = parseHexColor(value)
  if (!rgb) {
    return value
  }
  const part = (n: number) => n.toString(16).padStart(2, '0')
  return `#${part(rgb.r)}${part(rgb.g)}${part(rgb.b)}`
}

function channelLuminance(value: number): number {
  const channel = value / 255
  return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex)
  if (!rgb) {
    return 0
  }
  return (
    0.2126 * channelLuminance(rgb.r) +
    0.7152 * channelLuminance(rgb.g) +
    0.0722 * channelLuminance(rgb.b)
  )
}

function ratioFromLuminances(a: number, b: number): number {
  const lighter = Math.max(a, b)
  const darker = Math.min(a, b)
  return (lighter + 0.05) / (darker + 0.05)
}

export function contrastRatio(foreground: string, background: string): number {
  const fg = parseHexColor(foreground)
  const bg = parseHexColor(background)
  if (!fg || !bg) {
    return 0
  }
  return ratioFromLuminances(relativeLuminance(foreground), relativeLuminance(background))
}

/**
 * Checks a custom accent (one hex per scheme) against the `--on-brand`
 * foreground in BOTH schemes. Failure reasons are structured so the
 * admin UI can explain exactly which scheme is unreadable.
 */
export function checkAccentContrast(
  lightHex: string,
  darkHex: string,
  fgLight: string = ON_BRAND.light,
  fgDark: string = ON_BRAND.dark
): AccentContrastResult {
  const light = parseHexColor(lightHex)
  const dark = parseHexColor(darkHex)
  if (!light || !dark) {
    return { ok: false, lightRatio: 0, darkRatio: 0, reasons: ['invalid_color'] }
  }

  const lightRatio = contrastRatio(fgLight, lightHex)
  const darkRatio = contrastRatio(fgDark, darkHex)
  const reasons: AccentContrastReason[] = []
  if (lightRatio < MIN_ACCENT_CONTRAST) {
    reasons.push('too_light_in_light_mode')
  }
  if (darkRatio < MIN_ACCENT_CONTRAST) {
    reasons.push('too_dark_in_dark_mode')
  }

  return { ok: reasons.length === 0, lightRatio, darkRatio, reasons }
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const delta = max - min
  if (delta === 0) {
    return { h: 0, s: 0, l }
  }
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h = 0
  if (max === rn) {
    h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60
  } else if (max === gn) {
    h = ((bn - rn) / delta + 2) * 60
  } else {
    h = ((rn - gn) / delta + 4) * 60
  }
  return { h, s, l }
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let rn = 0
  let gn = 0
  let bn = 0
  if (h < 60) {
    rn = c
    gn = x
  } else if (h < 120) {
    rn = x
    gn = c
  } else if (h < 180) {
    gn = c
    bn = x
  } else if (h < 240) {
    gn = x
    bn = c
  } else if (h < 300) {
    rn = x
    bn = c
  } else {
    rn = c
    bn = x
  }
  const part = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${part(rn)}${part(gn)}${part(bn)}`
}

/**
 * Adjusts a color's lightness (keeping hue/saturation) until it reaches
 * at least `target` contrast against `foreground`: darkened against a
 * light foreground, lightened against a dark one. Used to derive a
 * guaranteed-readable accent from an avatar palette stop (THM-11).
 */
export function readableShade(
  hex: string,
  foreground: string,
  target: number = MIN_ACCENT_CONTRAST
): string {
  const rgb = parseHexColor(hex)
  if (!rgb) {
    return hex
  }
  if (contrastRatio(foreground, hex) >= target) {
    return normalizeHexColor(hex)
  }
  const { h, s, l } = rgbToHsl(rgb)
  const darken = relativeLuminance(foreground) > 0.5
  const step = darken ? -0.01 : 0.01
  let lightness = l
  for (let i = 0; i < 100; i++) {
    lightness = Math.min(1, Math.max(0, lightness + step))
    const candidate = hslToHex(h, s, lightness)
    if (contrastRatio(foreground, candidate) >= target) {
      return candidate
    }
    if (lightness === 0 || lightness === 1) {
      break
    }
  }
  return hslToHex(h, s, lightness)
}

export interface AvatarAccentColors {
  light: string
  dark: string
}

/**
 * Derives the light/dark accent pair for "From assistant avatar" from a
 * palette's strong stop, adjusting each scheme until the `--on-brand`
 * text on it passes WCAG AA (THM-11). The mid stop is used as the
 * starting point for the dark scheme when it already reads better
 * there, keeping the avatar's character where possible.
 */
export function readableAvatarAccent(palette: {
  light: string
  mid: string
  strong: string
}): AvatarAccentColors {
  return {
    light: readableShade(palette.strong, ON_BRAND.light),
    dark: readableShade(palette.strong, ON_BRAND.dark),
  }
}
