import vine from '@vinejs/vine'

/**
 * One web-chat text message (K089): the same 4096-character ceiling as
 * one Telegram message (K089-Q4), so a message behaves identically on
 * both entry points. Whitespace-only never reaches the service.
 */
export const webChatTextValidator = vine.create({
  text: vine.string().trim().minLength(1).maxLength(4096),
})
