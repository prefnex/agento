import vine from '@vinejs/vine'

const optionalTrimmedString = (max: number) => vine.string().trim().maxLength(max).optional()

/**
 * Feed save form (K058): the description and the sources
 * textarea (`[Label |] url` per line) plus the refresh cadence
 * and status. Blank fields arrive as empty strings from the page
 * and are normalized to "unchanged" by the controller; semantic
 * limits (prompt length, source count/URLs, the instance floor)
 * are the service's call.
 */
export const saveFeedValidator = vine.create({
  prompt: optionalTrimmedString(5000),
  sourcesText: optionalTrimmedString(10000),
  refreshEveryMinutes: vine.number().withoutDecimals().positive().optional(),
  status: vine.enum(['active', 'paused']).optional(),
})

export const setFeedStatusValidator = vine.create({
  status: vine.enum(['active', 'paused']),
})
