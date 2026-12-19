import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for assistant ideas (K054, IAM-12): foreign ids read as missing. */
export default class IdeaNotFoundException extends Exception {
  static status = 404
  static code = 'IDEA_NOT_FOUND'

  constructor() {
    super('Idea not found.', { code: 'IDEA_NOT_FOUND', status: 404 })
  }
}
