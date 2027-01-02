import vine from '@vinejs/vine'

/**
 * One web-chat text message (K089): the same 4096-character ceiling as
 * one Telegram message (K089-Q4), so a message behaves identically on
 * both entry points. Whitespace-only never reaches the service.
 */
export const webChatTextValidator = vine.create({
  text: vine.string().trim().minLength(1).maxLength(4096),
})

/**
 * Caption riding on a web-chat file (K090): same rule as the text
 * message when present; the file itself is checked by content in the
 * service, never by this schema (ACC-33). `hasMore` says other files of
 * the same message follow (ACC-51).
 */
export const webChatFileValidator = vine.create({
  caption: vine.string().trim().minLength(1).maxLength(4096).optional(),
  hasMore: vine.boolean().optional(),
})

/** The app names each message, so a repeated request stores it once (T109 API-33). */
const clientMessageId = () => vine.string().trim().toLowerCase().uuid()

export const appChatTextValidator = vine.create({
  text: vine.string().trim().minLength(1).maxLength(4096),
  clientMessageId: clientMessageId(),
})

export const appChatFileValidator = vine.create({
  caption: vine.string().trim().minLength(1).maxLength(4096).optional(),
  hasMore: vine.boolean().optional(),
  clientMessageId: clientMessageId(),
})
