/**
 * Shared assistant avatar catalog (ACC-28): the single source of truth
 * for the `avatar_preset` vocabulary stored on `assistant_profiles` and in
 * the admin `assistant_defaults`. The avatar is Agento's slime character;
 * the user picks its color and dresses it: headwear, eyewear, and an
 * outfit color, either piece by piece or as a ready-made look. Both the
 * server (validators, THM-11 accent resolution) and `inertia/` (renderers
 * and editor) import this file — the server via the `#theme/*` package
 * import, the client via the `#theme/*` Vite/tsconfig alias. Pure
 * TypeScript: no Adonis imports.
 *
 * Serialized form: a JSON string,
 * `{"color":"mint","headwear":"santa","eyewear":"none","outfit":"red"}`.
 * Older rows carry only a color, or the parts of the previous built
 * avatar, or the retired `accent` color, or are empty;
 * {@link parseAvatarPreset} reads what it knows and falls back to the
 * character as he comes. Submissions are validated strictly by
 * {@link isValidAvatarPreset} so bad ids are rejected instead of silently
 * stored.
 */

export const avatarColors = [
  'sky',
  'teal',
  'mint',
  'lilac',
  'rose',
  'peach',
  'sun',
  'silver',
] as const

export const avatarHeadwear = [
  'none',
  'hood',
  'cap',
  'beanie',
  'ghutra',
  'turban',
  'fez',
  'headset',
  'hardhat',
  'chef',
  'graduation',
  'cowboy',
  'crown',
  'party',
  'santa',
] as const

export const avatarEyewear = ['none', 'glasses', 'sunglasses', 'hearts', 'goggles'] as const

export const avatarOutfits = ['navy', 'black', 'white', 'red', 'orange', 'green', 'violet'] as const

export type AvatarColor = (typeof avatarColors)[number]
export type AvatarHeadwear = (typeof avatarHeadwear)[number]
export type AvatarEyewear = (typeof avatarEyewear)[number]
export type AvatarOutfit = (typeof avatarOutfits)[number]

export interface AvatarPreset {
  color: AvatarColor
  headwear: AvatarHeadwear
  eyewear: AvatarEyewear
  outfit: AvatarOutfit
}

export const defaultAvatarPreset: AvatarPreset = {
  color: 'sky',
  headwear: 'none',
  eyewear: 'none',
  outfit: 'navy',
}

/** Ready-made looks; the color stays the user's own. */
export const avatarLooks = {
  classic: { headwear: 'none', eyewear: 'none', outfit: 'navy' },
  hooded: { headwear: 'hood', eyewear: 'none', outfit: 'navy' },
  engineer: { headwear: 'hardhat', eyewear: 'glasses', outfit: 'orange' },
  christmas: { headwear: 'santa', eyewear: 'none', outfit: 'red' },
  arab: { headwear: 'ghutra', eyewear: 'none', outfit: 'white' },
  gamer: { headwear: 'headset', eyewear: 'glasses', outfit: 'violet' },
  chef: { headwear: 'chef', eyewear: 'none', outfit: 'white' },
} as const satisfies Record<string, Omit<AvatarPreset, 'color'>>

export type AvatarLook = keyof typeof avatarLooks

export interface AvatarPalette {
  /** How the character's blue renders are recolored, in CSS filter terms. */
  hue: number
  saturation: number
  brightness: number
  /** The color as a hex: the working ring, and the THM-11 theme accent. */
  strong: string
}

export const avatarPalettes: Record<AvatarColor, AvatarPalette> = {
  sky: { hue: 0, saturation: 1, brightness: 1, strong: '#2f7fe0' },
  teal: { hue: -28, saturation: 1.1, brightness: 1, strong: '#0f8f95' },
  mint: { hue: -62, saturation: 1.05, brightness: 1.04, strong: '#1f9a63' },
  lilac: { hue: 48, saturation: 1.1, brightness: 1.02, strong: '#6d4ae0' },
  rose: { hue: 118, saturation: 1.35, brightness: 1.08, strong: '#d93a78' },
  peach: { hue: 172, saturation: 1.5, brightness: 1.1, strong: '#e2643a' },
  sun: { hue: -168, saturation: 1.7, brightness: 1.22, strong: '#d99a00' },
  silver: { hue: 0, saturation: 0.08, brightness: 1.08, strong: '#6b7280' },
}

/**
 * Cloth colors, from its shadows to its highlights. `navy` is what the
 * renders wear, so it needs none.
 */
export const outfitRamps: Record<AvatarOutfit, readonly [string, string, string] | null> = {
  navy: null,
  black: ['#08090c', '#24262d', '#646a78'],
  white: ['#8e96a8', '#dde1e9', '#ffffff'],
  red: ['#5c0a12', '#c21f2c', '#f26a66'],
  orange: ['#8a3200', '#f27a12', '#ffb95e'],
  green: ['#0c3a22', '#1f8a4f', '#74cf97'],
  violet: ['#2a1563', '#6a43cf', '#ad92f5'],
}

/** The arms of the glasses, or the strap of the goggles. */
export const eyewearArms: Record<Exclude<AvatarEyewear, 'none'>, string> = {
  glasses: '#0d0d10',
  sunglasses: '#0d0d10',
  hearts: '#a80f18',
  goggles: '#3a3d4c',
}

/** The swatch shown for each outfit in the editor. */
export const outfitSwatches: Record<AvatarOutfit, string> = {
  navy: '#23264a',
  black: '#24262d',
  white: '#f1f3f7',
  red: '#c21f2c',
  orange: '#f27a12',
  green: '#1f8a4f',
  violet: '#6a43cf',
}

/**
 * Fixed colors of the vector eyes and mouth drawn over the character's
 * render. Kept here so `inertia/` carries no raw color literals.
 */
export const characterInk = {
  /** Flat ink of the small avatar's features. */
  flat: '#2a2740',
  eyeLight: '#4d4a63',
  eyeMid: '#2f2c42',
  eyeDark: '#23213a',
  eyeRim: '#3d5fb0',
  eyeShine: '#a9adc6',
  eyeGlint: '#c3c8dc',
  smile: '#56658f',
  mouth: '#2c3a78',
} as const

function oneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value)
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

/** Resolves any stored `avatar_preset` to a usable one. */
export function parseAvatarPreset(raw: unknown): AvatarPreset {
  const { color, headwear, eyewear, outfit } = asRecord(raw) ?? {}
  return {
    color: oneOf(avatarColors, color) ? color : defaultAvatarPreset.color,
    headwear: oneOf(avatarHeadwear, headwear) ? headwear : defaultAvatarPreset.headwear,
    eyewear: oneOf(avatarEyewear, eyewear) ? eyewear : defaultAvatarPreset.eyewear,
    outfit: oneOf(avatarOutfits, outfit) ? outfit : defaultAvatarPreset.outfit,
  }
}

/**
 * Strict check for submissions: a color is required, and whatever else is
 * sent has to be known. The empty string (nothing chosen yet) stays valid
 * so existing unset values keep round-tripping.
 */
export function isValidAvatarPreset(raw: unknown): boolean {
  if (typeof raw === 'string' && raw.trim() === '') {
    return true
  }
  const record = asRecord(raw)
  return (
    record !== null &&
    oneOf(avatarColors, record.color) &&
    (record.headwear === undefined || oneOf(avatarHeadwear, record.headwear)) &&
    (record.eyewear === undefined || oneOf(avatarEyewear, record.eyewear)) &&
    (record.outfit === undefined || oneOf(avatarOutfits, record.outfit))
  )
}

/** Canonical serialized form stored in `avatar_preset` columns. */
export function serializeAvatarPreset(preset: Partial<AvatarPreset>): string {
  return JSON.stringify(parseAvatarPreset(preset))
}
