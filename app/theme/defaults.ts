export const accents = {
  blue: { light: '#0a66d9', dark: '#4c9bff' },
  violet: { light: '#6d4ae0', dark: '#a48bff' },
  teal: { light: '#0e7c7b', dark: '#3cc4c0' },
  green: { light: '#1f7a3a', dark: '#4cc46e' },
  orange: { light: '#c2560a', dark: '#ff9a4c' },
  pink: { light: '#c2266d', dark: '#ff74b0' },
  graphite: { light: '#111112', dark: '#f5f5f7' },
} as const

export const fonts = {
  plex: '"IBM Plex Sans Arabic", "IBM Plex Sans", system-ui, sans-serif',
  readex: '"Readex Pro", system-ui, sans-serif',
  system: 'system-ui, "Segoe UI", Tahoma, sans-serif',
} as const

export const presets = {
  soft: { radius: 1, density: 'comfortable', font: 'plex' },
  round: { radius: 1.5, density: 'spacious', font: 'readex' },
  compact: { radius: 0.75, density: 'compact', font: 'plex' },
  sharp: { radius: 0.25, density: 'comfortable', font: 'system' },
} as const

export const themeDefaults: Theme = {
  accent: 'blue',
  preset: 'soft',
  glass: 'on',
  mode: 'system',
}

export type Accent = keyof typeof accents
export type FontName = keyof typeof fonts
export type PresetName = keyof typeof presets
export type Density = (typeof presets)[PresetName]['density']
export type Glass = 'on' | 'reduced'
export type Mode = 'light' | 'dark' | 'system'
export type Scheme = 'light' | 'dark'

export interface Theme {
  accent: Accent
  preset: PresetName
  glass: Glass
  mode: Mode
}
