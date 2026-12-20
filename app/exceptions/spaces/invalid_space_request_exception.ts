import { Exception } from '@adonisjs/core/exceptions'

/** Stable refusal reasons for a malformed space request (K069). */
export type InvalidSpaceReason =
  'invalid_name' | 'invalid_description' | 'invalid_item_type' | 'item_not_found' | 'empty_update'

/**
 * Honest refusal of a space request (K069): a blank/oversize name,
 * an unknown item kind, or — under OVR-24 — an item that does not
 * exist for this user (another user's item reads exactly like a
 * missing one). Nothing is persisted.
 */
export default class InvalidSpaceRequestException extends Exception {
  static status = 422
  static code = 'INVALID_SPACE_REQUEST'

  readonly reason: InvalidSpaceReason

  constructor(reason: InvalidSpaceReason, message?: string) {
    const defaults: Record<InvalidSpaceReason, string> = {
      invalid_name: 'The space name is required.',
      invalid_description: 'The space description is too long.',
      invalid_item_type: 'That kind of item cannot be grouped.',
      item_not_found: 'That item was not found.',
      empty_update: 'Nothing to update.',
    }
    super(message ?? defaults[reason], { code: 'INVALID_SPACE_REQUEST', status: 422 })
    this.reason = reason
  }
}
