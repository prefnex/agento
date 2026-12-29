import {
  avatarPalettes,
  eyewearArms,
  outfitRamps,
  type AvatarColor,
  type AvatarEyewear,
  type AvatarHeadwear,
  type AvatarOutfit,
  type AvatarPreset,
} from '#theme/avatar_parts'
import beanie from '~/assets/assistant/wear/beanie.webp'
import cap from '~/assets/assistant/wear/cap.webp'
import chef from '~/assets/assistant/wear/chef.webp'
import cowboy from '~/assets/assistant/wear/cowboy.webp'
import crown from '~/assets/assistant/wear/crown.webp'
import fez from '~/assets/assistant/wear/fez.webp'
import ghutra from '~/assets/assistant/wear/ghutra.webp'
import glasses from '~/assets/assistant/wear/glasses.webp'
import goggles from '~/assets/assistant/wear/goggles.webp'
import graduation from '~/assets/assistant/wear/graduation.webp'
import hardhat from '~/assets/assistant/wear/hardhat.webp'
import headset from '~/assets/assistant/wear/headset.webp'
import hearts from '~/assets/assistant/wear/hearts.webp'
import hood from '~/assets/assistant/wear/hood.webp'
import party from '~/assets/assistant/wear/party.webp'
import santa from '~/assets/assistant/wear/santa.webp'
import sunglasses from '~/assets/assistant/wear/sunglasses.webp'
import turban from '~/assets/assistant/wear/turban.webp'

/**
 * How the character is dressed (ACC-28), shared by the clips, the live
 * face, and the small avatar. Everything is placed in the units of the
 * original render: a 720 square with the head's middle at `HEAD`.
 */

/** Every accessory is drawn in this square, around the render's own. */
export const WEAR_BOX = { x: -320 / 3, y: -640 / 3, size: 2800 / 3 }

/** The head's outline from the ears up; his antennae stand outside it. */
export const HEAD_DOME = { cx: 360, cy: 402, rx: 291, ry: 283 }

/** How deep his eyes sit from the middle of the head: how far a turn moves them. */
export const EYE_DEPTH = 270
/** Where the arms of glasses reach the sides of the head, from its middle. */
export const EAR = { x: 286, y: 345 }
/** The cups of the headphones: their middle, half width, and inner edge. */
export const CUPS = { at: 324, half: 76, inner: 248 }

interface Headwear {
  src: string
  /** Half its width: its middle turns with the face, its outline stays. */
  half: number
  /** Sits on the ears, so the far side goes behind the head as he turns. */
  cups?: true
  /** How far the picture shrinks, toward his chest, to fit it in the ring. */
  zoom: number
  /** The same for the small avatar, which is a face with no body. */
  faceZoom: number
  /** Cloth that hides the antennae, with an opening that follows the face. */
  wrap?: true
  /**
   * Made of the hoodie's own cloth: it takes the outfit's color and comes
   * up out of the collar, which covers its lower end.
   */
  cloth?: true
}

const headwear: Record<Exclude<AvatarHeadwear, 'none'>, Headwear> = {
  hood: { src: hood, half: 340, zoom: 0.96, faceZoom: 0.83, wrap: true, cloth: true },
  cap: { src: cap, half: 129, zoom: 0.95, faceZoom: 0.87 },
  beanie: { src: beanie, half: 293, zoom: 0.82, faceZoom: 0.73, wrap: true },
  ghutra: { src: ghutra, half: 348, zoom: 0.94, faceZoom: 0.8, wrap: true },
  turban: { src: turban, half: 289, zoom: 0.88, faceZoom: 0.79 },
  fez: { src: fez, half: 133, zoom: 0.9, faceZoom: 0.8 },
  headset: { src: headset, half: 400, zoom: 0.87, faceZoom: 0.71, cups: true },
  hardhat: { src: hardhat, half: 158, zoom: 0.95, faceZoom: 0.9 },
  chef: { src: chef, half: 189, zoom: 0.81, faceZoom: 0.71 },
  graduation: { src: graduation, half: 264, zoom: 0.92, faceZoom: 0.82 },
  cowboy: { src: cowboy, half: 316, zoom: 0.9, faceZoom: 0.79 },
  crown: { src: crown, half: 152, zoom: 0.89, faceZoom: 0.8 },
  party: { src: party, half: 78, zoom: 0.83, faceZoom: 0.74 },
  santa: { src: santa, half: 250, zoom: 0.85, faceZoom: 0.76 },
}

interface Eyewear {
  src: string
  /** Where an arm leaves the frame, from the middle of the head. */
  hinge: { x: number; y: number }
  arm: string
  armWidth: number
  /** A strap goes all the way round instead of ending at the ear. */
  strap?: true
}

const eyewear: Record<Exclude<AvatarEyewear, 'none'>, Eyewear> = {
  glasses: { src: glasses, hinge: { x: 252, y: 327 }, arm: eyewearArms.glasses, armWidth: 11 },
  sunglasses: {
    src: sunglasses,
    hinge: { x: 232, y: 280 },
    arm: eyewearArms.sunglasses,
    armWidth: 15,
  },
  hearts: { src: hearts, hinge: { x: 222, y: 278 }, arm: eyewearArms.hearts, armWidth: 15 },
  goggles: {
    src: goggles,
    hinge: { x: 268, y: 300 },
    arm: eyewearArms.goggles,
    armWidth: 40,
    strap: true,
  },
}

/**
 * How visible a side of the head is in front, from 1 facing us to 0 gone
 * behind, as he turns away from it. `turn` is the sine of the angle, and
 * is positive when he looks toward the picture's right.
 */
export function sideInFront(side: -1 | 1, turn: number): number {
  const away = Math.min(1, Math.max(0, (side * turn - 0.03) / 0.13))
  return 1 - away * away * (3 - 2 * away)
}

export type Matrix3 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]
export type Ramp = readonly [Rgb, Rgb, Rgb]
export type Rgb = readonly [number, number, number]

export interface CharacterLook {
  headwear: Headwear | null
  eyewear: Eyewear | null
  /** Recolors his body; null keeps the renders' blue. */
  body: Matrix3 | null
  /** Recolors the cloth; null keeps the renders' navy. */
  cloth: Ramp | null
}

export function characterLook(preset: AvatarPreset): CharacterLook {
  return {
    headwear: preset.headwear === 'none' ? null : headwear[preset.headwear],
    eyewear: preset.eyewear === 'none' ? null : eyewear[preset.eyewear],
    body: bodyMatrix(preset.color),
    cloth: clothRamp(preset.outfit),
  }
}

/** The color as a CSS filter, for a plain image of him. */
export function bodyFilter(color: AvatarColor): string {
  const { hue, saturation, brightness } = avatarPalettes[color]
  return color === 'sky'
    ? 'none'
    : `hue-rotate(${hue}deg) saturate(${saturation}) brightness(${brightness})`
}

/** The same recoloring as {@link bodyFilter}, as one matrix (row by row). */
function bodyMatrix(color: AvatarColor): Matrix3 | null {
  if (color === 'sky') {
    return null
  }
  const { hue, saturation, brightness } = avatarPalettes[color]
  const cos = Math.cos((hue * Math.PI) / 180)
  const sin = Math.sin((hue * Math.PI) / 180)
  // Both from the Filter Effects specification.
  const rotate = [
    0.213 + cos * 0.787 - sin * 0.213,
    0.715 - cos * 0.715 - sin * 0.715,
    0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143,
    0.715 + cos * 0.285 + sin * 0.14,
    0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787,
    0.715 - cos * 0.715 + sin * 0.715,
    0.072 + cos * 0.928 + sin * 0.072,
  ]
  const s = saturation
  const saturate = [
    0.213 + 0.787 * s,
    0.715 - 0.715 * s,
    0.072 - 0.072 * s,
    0.213 - 0.213 * s,
    0.715 + 0.285 * s,
    0.072 - 0.072 * s,
    0.213 - 0.213 * s,
    0.715 - 0.715 * s,
    0.072 + 0.928 * s,
  ]
  const cell = (row: number, column: number) =>
    brightness *
    (saturate[row * 3] * rotate[column] +
      saturate[row * 3 + 1] * rotate[column + 3] +
      saturate[row * 3 + 2] * rotate[column + 6])
  return [
    cell(0, 0),
    cell(0, 1),
    cell(0, 2),
    cell(1, 0),
    cell(1, 1),
    cell(1, 2),
    cell(2, 0),
    cell(2, 1),
    cell(2, 2),
  ]
}

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

function clothRamp(outfit: AvatarOutfit): Ramp | null {
  const ramp = outfitRamps[outfit]
  return ramp && [hexToRgb(ramp[0]), hexToRgb(ramp[1]), hexToRgb(ramp[2])]
}

function applyMatrix([r, g, b]: Rgb, m: Matrix3): Rgb {
  return [
    r * m[0] + g * m[1] + b * m[2],
    r * m[3] + g * m[4] + b * m[5],
    r * m[6] + g * m[7] + b * m[8],
  ]
}

/** How bright the navy cloth is at each step of a ramp. */
export const CLOTH_STEPS = [0.03, 0.15, 0.42] as const

function applyRamp([r, g, b]: Rgb, ramp: Ramp): Rgb {
  const light = 0.3 * r + 0.59 * g + 0.11 * b
  const upper = light > CLOTH_STEPS[1]
  const [from, to] = upper ? [ramp[1], ramp[2]] : [ramp[0], ramp[1]]
  const [start, end] = upper ? [CLOTH_STEPS[1], CLOTH_STEPS[2]] : [CLOTH_STEPS[0], CLOTH_STEPS[1]]
  const t = Math.min(1, Math.max(0, (light - start) / (end - start)))
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ]
}

/** One of the fixed ink colors, as it looks on a recolored body. */
export function tintInk(hex: string, body: Matrix3 | null): string {
  if (!body) {
    return hex
  }
  const channels = applyMatrix(hexToRgb(hex), body).map((value) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, '0')
  )
  return `#${channels.join('')}`
}

const images = new Map<string, Promise<HTMLImageElement>>()

export function loadImage(src: string): Promise<HTMLImageElement> {
  let image = images.get(src)
  if (!image) {
    const element = new Image()
    element.src = src
    image = element.decode().then(() => element)
    image.catch(() => images.delete(src))
    images.set(src, image)
  }
  return image
}

/** Recolors a whole picture of his body or his cloth into a new image URL. */
export async function recolorImage(
  src: string,
  tint: { body: Matrix3 } | { cloth: Ramp }
): Promise<string> {
  const image = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    throw new Error('Canvas is not available')
  }
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = pixels
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) {
      continue
    }
    const color: Rgb = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255]
    const next = 'body' in tint ? applyMatrix(color, tint.body) : applyRamp(color, tint.cloth)
    data[i] = next[0] * 255
    data[i + 1] = next[1] * 255
    data[i + 2] = next[2] * 255
  }
  context.putImageData(pixels, 0, 0)
  return canvas.toDataURL('image/webp', 0.92)
}
