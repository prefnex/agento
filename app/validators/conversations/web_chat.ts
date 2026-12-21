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
 * service, never by this schema (ACC-33).
 */
export const webChatFileValidator = vine.create({
  caption: vine.string().trim().minLength(1).maxLength(4096).optional(),
})
