import { Exception } from '@adonisjs/core/exceptions'

/**
 * The chat attachment's temp bytes are gone (FIL-20's one-hour temp
 * window): saving to the vault can no longer happen, and the honest
 * answer is to ask the user to re-send the file (FIL-21) — never a
 * silent success or a fabricated copy.
 */
export default class ChatAttachmentExpiredException extends Exception {
  static status = 422
  static code = 'CHAT_ATTACHMENT_EXPIRED'

  constructor() {
    super('The attachment is no longer available; please send it again.', {
      code: 'CHAT_ATTACHMENT_EXPIRED',
      status: 422,
    })
  }
}
