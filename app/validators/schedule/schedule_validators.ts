import vine from '@vinejs/vine'

/** Dashboard reminder creation (K055): one-shot datetime or RRULE text. */
export const createReminderValidator = vine.create({
  body: vine.string().trim().minLength(1).maxLength(1000),
  fireAt: vine.string().trim().minLength(1).maxLength(80).optional(),
  recurrence: vine.string().trim().minLength(1).maxLength(500).optional(),
})

/** Dashboard reminder edit: body and/or a fresh schedule. */
export const updateReminderValidator = vine.create({
  body: vine.string().trim().minLength(1).maxLength(1000).optional(),
  fireAt: vine.string().trim().minLength(1).maxLength(80).optional(),
  recurrence: vine.string().trim().minLength(1).maxLength(500).optional(),
})

/** Dashboard/card snooze (SCH-02): minutes, defaulting to one hour.
 * `occurrenceAt` (ISO) is the delivered-occurrence hint a fire
 * card carries (K055-R2); absent on pending-row snoozes. */
export const snoozeReminderValidator = vine.create({
  minutes: vine.number().withoutDecimals().min(1).max(10080).optional(),
  occurrenceAt: vine.string().trim().minLength(1).maxLength(80).optional(),
})
