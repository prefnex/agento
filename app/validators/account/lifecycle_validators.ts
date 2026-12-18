import vine from '@vinejs/vine'

export const PAUSE_DURATIONS = ['1h', '24h', '7d', 'indefinite'] as const

export type PauseDuration = (typeof PAUSE_DURATIONS)[number]

export const pauseAssistantValidator = vine.create({
  duration: vine.enum(PAUSE_DURATIONS),
})
