import vine from '@vinejs/vine'

/** Dashboard snooze (K054): until tomorrow or for seven days. */
export const snoozeIdeaValidator = vine.create({
  choice: vine.enum(['tomorrow', 'week'] as const),
})
