/**
 * Shared avatar catalog (K025, ACC-28): the single source of truth for the
 * `avatar_preset` vocabulary stored on `assistant_profiles` and in the
 * admin `assistant_defaults`. Both the server (validators, K026's THM-11
 * accent resolution) and `inertia/` (avatar renderer and builder) import
 * this file — the server via the `#theme/*` package import, the client via
 * the `#theme/*` Vite/tsconfig alias. Pure TypeScript: no Adonis imports.
 *
 * Serialized form: a JSON string with the five part ids in a fixed key
 * order, e.g. `{"shape":"blob","eyes":"dots","mouth":"smile","accessory":"none","color":"accent"}`.
 * Legacy or partial stored values (empty string from K024, unknown ids)
 * resolve per-part to the defaults in {@link parseAvatarPreset}; submissions
 * are validated strictly by {@link isValidAvatarPreset} so bad ids are
 * rejected instead of silently stored.
 */

export const avatarShapes = ['round', 'drop', 'blob', 'squircle'] as const
export const avatarEyes = ['dots', 'happy', 'curious', 'sleepy'] as const
export const avatarMouths = ['smile', 'grin', 'open', 'flat'] as const
export const avatarAccessories = ['none', 'glasses', 'headset', 'sprout', 'bow'] as const
export const avatarColors = ['accent', 'sky', 'mint', 'peach', 'lilac', 'sun'] as const

export type AvatarShape = (typeof avatarShapes)[number]
export type AvatarEyes = (typeof avatarEyes)[number]
export type AvatarMouth = (typeof avatarMouths)[number]
export type AvatarAccessory = (typeof avatarAccessories)[number]
export type AvatarColor = (typeof avatarColors)[number]

export interface AvatarPreset {
  shape: AvatarShape
  eyes: AvatarEyes
  mouth: AvatarMouth
  accessory: AvatarAccessory
  color: AvatarColor
}

export const defaultAvatarPreset: AvatarPreset = {
  shape: 'blob',
  eyes: 'dots',
  mouth: 'smile',
  accessory: 'none',
  color: 'accent',
}

/**
 * Curated palettes for the non-accent avatar colors (Avatar mockup):
 * light stop, mid stop, and strong stop used for the working ring.
 * `'accent'` has no fixed hex — it renders from `var(--brand)` and is
 * resolved to the active theme accent by K026 (THM-11), which needs
 * these hexes for its WCAG contrast check against the muted stops.
 */
export const avatarPalettes = {
  sky: { light: '#cfe8ff', mid: '#6fb2ff', strong: '#2f7fe0' },
  mint: { light: '#d4f7e6', mid: '#6fd3a4', strong: '#1f9a63' },
  peach: { light: '#ffe2d2', mid: '#ffaa86', strong: '#e2643a' },
  lilac: { light: '#eadfff', mid: '#b49bff', strong: '#6d4ae0' },
  sun: { light: '#fff3c4', mid: '#ffd25e', strong: '#d99a00' },
} as const satisfies Record<Exclude<AvatarColor, 'accent'>, Record<string, string>>

export type AvatarPaletteColor = Exclude<AvatarColor, 'accent'>
export interface AvatarPalette {
  light: string
  mid: string
  strong: string
}

/** Accent palette: derived from the active theme brand token, no fixed hex. */
export const avatarAccentPalette: AvatarPalette = {
  light: 'color-mix(in oklab, var(--brand) 22%, white)',
  mid: 'color-mix(in oklab, var(--brand) 62%, white)',
  strong: 'var(--brand)',
}

export function avatarPaletteForColor(color: AvatarColor): AvatarPalette {
  return color === 'accent' ? avatarAccentPalette : avatarPalettes[color]
}

/**
 * Fixed artwork colors used inside the SVG face (ink features, blush,
 * accessory accents). Kept here with the palettes so `inertia/` carries
 * no raw color literals (theme foundation rule).
 */
export const avatarArtworkColors = {
  ink: '#1b1b2f',
  white: '#ffffff',
  blush: '#ff7a90',
  sproutDark: '#1f7a3a',
  sproutLight: '#3fbf6a',
  sproutMid: '#5fd486',
  bow: '#ff5c86',
} as const

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return null
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
}

/**
 * Resolves a stored `avatar_preset` (serialized string, already-parsed
 * object, or anything else) to a complete preset. Each part falls back
 * independently to the builder default, so a partial or legacy value
 * (for example K024's empty string) still yields a usable avatar.
 */
export function parseAvatarPreset(raw: unknown): AvatarPreset {
  const record = asRecord(raw)
  if (!record) {
    return { ...defaultAvatarPreset }
  }
  return {
    shape: pick(avatarShapes, record.shape, defaultAvatarPreset.shape),
    eyes: pick(avatarEyes, record.eyes, defaultAvatarPreset.eyes),
    mouth: pick(avatarMouths, record.mouth, defaultAvatarPreset.mouth),
    accessory: pick(avatarAccessories, record.accessory, defaultAvatarPreset.accessory),
    color: pick(avatarColors, record.color, defaultAvatarPreset.color),
  }
}

/**
 * Strict shape check for submissions: every part must be present and an
 * allowed id. The empty string (the K024 "no avatar preset stored"
 * sentinel) stays valid so existing unset values keep round-tripping.
 */
export function isValidAvatarPreset(raw: unknown): boolean {
  if (typeof raw === 'string' && raw.trim() === '') {
    return true
  }
  const record = asRecord(raw)
  if (!record) {
    return false
  }
  return (
    (avatarShapes as readonly string[]).includes(record.shape as string) &&
    (avatarEyes as readonly string[]).includes(record.eyes as string) &&
    (avatarMouths as readonly string[]).includes(record.mouth as string) &&
    (avatarAccessories as readonly string[]).includes(record.accessory as string) &&
    (avatarColors as readonly string[]).includes(record.color as string)
  )
}

/** Canonical serialized form stored in `avatar_preset` columns. */
export function serializeAvatarPreset(preset: Partial<AvatarPreset>): string {
  const resolved = parseAvatarPreset(preset)
  return JSON.stringify({
    shape: resolved.shape,
    eyes: resolved.eyes,
    mouth: resolved.mouth,
    accessory: resolved.accessory,
    color: resolved.color,
  })
}

export function randomAvatarPreset(random: () => number = Math.random): AvatarPreset {
  const pickRandom = <T>(options: readonly T[]): T =>
    options[Math.min(options.length - 1, Math.floor(random() * options.length))]
  return {
    shape: pickRandom(avatarShapes),
    eyes: pickRandom(avatarEyes),
    mouth: pickRandom(avatarMouths),
    accessory: pickRandom(avatarAccessories),
    color: pickRandom(avatarColors),
  }
}
