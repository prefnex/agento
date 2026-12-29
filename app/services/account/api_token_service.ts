import { inject } from '@adonisjs/core'
import User from '#models/user'
import AccessTokenRepository from '#repositories/account/access_token_repository'
import DeviceService, { type SignInDeviceMeta } from '#services/account/device_service'
import type { Actor } from '#services/actor'

export interface IssuedApiToken {
  /** The plain token. It exists only here: the database keeps its hash. */
  token: string
  deviceId: string
}

/** The device this API request is signed in on (API-11). */
export function currentDeviceId(user: User): string {
  if (!user.currentAccessToken?.name) {
    throw new Error('currentDeviceId needs a user signed in with an access token')
  }
  return user.currentAccessToken.name
}

/**
 * The app's access tokens (IAM-17, T109 API-10..12). A token belongs to
 * one `user_devices` row, so signing a device out, a password change
 * and closing the account end it with no code of their own.
 */
@inject()
export default class ApiTokenService {
  constructor(
    private devices: DeviceService,
    private tokens: AccessTokenRepository
  ) {}

  async issue(user: User, meta: SignInDeviceMeta): Promise<IssuedApiToken> {
    const deviceId = await this.devices.registerSignIn(user.id, meta)
    const token = await User.accessTokens.create(user, ['*'], { name: deviceId })
    return { token: token.value!.release(), deviceId }
  }

  /** Signs the app out: revokes its device (IAM-16) and deletes the token. */
  async revokeCurrent(actor: Actor, deviceId: string): Promise<void> {
    await this.devices.revokeCurrentOnLogout(actor.userId, deviceId, actor.via)
    await this.tokens.deleteForDevice(actor.userId, deviceId)
  }

  /** Daily cleanup: tokens whose device was revoked or deleted. */
  deleteOrphanedTokens(): Promise<void> {
    return this.tokens.deleteWithoutActiveDevice()
  }
}
