import vine from '@vinejs/vine'

/**
 * Blank means "keep unchanged" (K041 rotate semantics): HTML forms
 * submit every field, so an empty/whitespace value becomes `undefined`
 * and the service keeps the stored (or env) value. `transform` runs
 * after the trim, mirroring the instance-settings form pattern.
 */
const blankToUndefined = () =>
  vine
    .string()
    .trim()
    .maxLength(512)
    .optional()
    .transform((value) => (value ? value : undefined))

/** One-click connect (K080): the BotFather token is the only input. */
export const telegramConnectValidator = vine.create({
  botToken: vine.string().trim().minLength(1).maxLength(512),
})

/** Test-before-save: an optional in-memory token override, blank = saved/env token. */
export const telegramTestConnectionValidator = vine.create({
  botToken: blankToUndefined(),
})

export const telegramRotateSecretValidator = vine.create({})

export const telegramReregisterValidator = vine.create({})

export const telegramDisconnectValidator = vine.create({})
