import { Exception } from '@adonisjs/core/exceptions'

export default class ChannelIdentityNotFoundException extends Exception {
  static status = 404
  static code = 'CHANNEL_IDENTITY_NOT_FOUND'

  constructor() {
    super('Channel identity not found.', { code: 'CHANNEL_IDENTITY_NOT_FOUND', status: 404 })
  }
}
