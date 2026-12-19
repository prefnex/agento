import { Exception } from '@adonisjs/core/exceptions'

export default class AiProviderNotFoundException extends Exception {
  static status = 404
  static code = 'AI_PROVIDER_NOT_FOUND'

  constructor() {
    super('The AI provider was not found.', {
      code: 'AI_PROVIDER_NOT_FOUND',
      status: 404,
    })
  }
}
