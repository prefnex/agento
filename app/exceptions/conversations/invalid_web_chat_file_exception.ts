import { Exception } from '@adonisjs/core/exceptions'

export type InvalidWebChatFileReason =
  'file_required' | 'too_large' | 'type_mismatch' | 'unsupported_type'

const MESSAGES: Record<InvalidWebChatFileReason, string> = {
  file_required: 'A file is required.',
  too_large: 'The file is larger than the maximum allowed size.',
  type_mismatch: 'The file content does not match its type.',
  unsupported_type: 'This file type is not supported.',
}

/**
 * A web-chat file send refused before anything was stored (K090):
 * missing file, over the size cap, or content that does not sniff as
 * its claimed type (ACC-33). The exception handler flashes the
 * localized reason and redirects back to the composer.
 */
export default class InvalidWebChatFileException extends Exception {
  static status = 422
  static code = 'INVALID_WEB_CHAT_FILE'

  constructor(public reason: InvalidWebChatFileReason) {
    super(MESSAGES[reason], { code: 'INVALID_WEB_CHAT_FILE', status: 422 })
  }
}
