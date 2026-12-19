import vine from '@vinejs/vine'

/** Dashboard reminder creation (K055): one-shot datetime or RRULE text. */
export const createReminderValidator = vine.create({
  body: vine.string().trim().minLength(1).maxLength(1000),
  fireAt: vine.string().trim().minLength(1).maxLength(80).optional(),
  recurrence: vine.string().trim().minLength(1).maxLength(500).optional(),
  /** K056: `third_party` schedules through the exact-version approval path. */
  kind: vine.enum(['self', 'third_party']).optional(),
  recipientChannel: vine.string().trim().minLength(1).maxLength(50).optional(),
  recipientExternalId: vine.string().trim().minLength(1).maxLength(200).optional(),
})

/** Dashboard reminder edit: body and/or a fresh schedule. */
export const updateReminderValidator = vine.create({
  body: vine.string().trim().minLength(1).maxLength(1000).optional(),
  fireAt: vine.string().trim().minLength(1).maxLength(80).optional(),
  recurrence: vine.string().trim().minLength(1).maxLength(500).optional(),
  /** K056: third-party edit fields (fresh approval via the service). */
  recipientChannel: vine.string().trim().minLength(1).maxLength(50).optional(),
  recipientExternalId: vine.string().trim().minLength(1).maxLength(200).optional(),
})

/** Dashboard/card snooze (SCH-02): minutes, defaulting to one hour. */
export const snoozeReminderValidator = vine.create({
  minutes: vine.number().withoutDecimals().min(1).max(10080).optional(),
})
