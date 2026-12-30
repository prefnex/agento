import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { urlFor } from '@adonisjs/core/services/url_builder'
import { appActor } from '#controllers/api/v1/app_actor'
import { sendVaultKey } from '#controllers/temporary_file'
import ApiSignInService from '#services/account/api_sign_in_service'
import CredentialChangeService from '#services/account/credential_change_service'
import DeviceService from '#services/account/device_service'
import PasskeyService from '#services/account/passkey_service'
import ReauthService from '#services/account/reauth_service'
import TwoFactorService from '#services/account/two_factor_service'
import VaultKeyService from '#services/keys/vault_key_service'
import SettingsDataService from '#services/settings/settings_data_service'
import env from '#start/env'
import { changePasswordValidator } from '#validators/account/password_validators'
import { confirmTwoFactorValidator } from '#validators/account/two_factor_validators'
import { rotateVaultKeyValidator } from '#validators/keys/vault_key_validators'
import { updateScreenControlValidator } from '#validators/screen_control/screen_control_validators'

/**
 * Everything that changes here needs an identity confirmed in the last 15
 * minutes (IAM-14), except screen control, which is not a way to sign in.
 */
@inject()
export default class SecuritySettingsController {
  constructor(
    private settings: SettingsDataService,
    private signIn: ApiSignInService,
    private reauth: ReauthService,
    private credentials: CredentialChangeService,
    private twoFactor: TwoFactorService,
    private passkeys: PasskeyService,
    private devices: DeviceService,
    private vaultKeys: VaultKeyService
  ) {}

  private deviceState({ auth }: HttpContext) {
    return this.signIn.deviceState(auth.getUserOrFail())
  }

  /** The device in use, once its identity was confirmed lately. */
  private async confirmedDevice(ctx: HttpContext): Promise<string> {
    const { deviceId, reauthenticatedAt } = await this.deviceState(ctx)
    this.reauth.assertFresh(reauthenticatedAt)
    return deviceId
  }

  async show(ctx: HttpContext) {
    await appActor(ctx)
    const user = ctx.auth.getUserOrFail()
    const { twoFactorSetup, twoFactorRecoveryCodes, ...security } =
      await this.settings.securityData(user, await this.deviceState(ctx))
    return ctx.serialize(security)
  }

  /** This app stays signed in; the site and every other device don't (ACC-07). */
  async changePassword(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const deviceId = await this.confirmedDevice(ctx)
    const { currentPassword, password } = await ctx.request.validateUsing(changePasswordValidator)
    await this.credentials.changePassword(actor, currentPassword, password, deviceId)
    return ctx.response.noContent()
  }

  async beginTwoFactor(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(await this.signIn.beginTwoFactorSetup(ctx.auth.getUserOrFail()))
  }

  async confirmTwoFactor(ctx: HttpContext) {
    await appActor(ctx)
    const { code } = await ctx.request.validateUsing(confirmTwoFactorValidator)
    return ctx.serialize(await this.signIn.confirmTwoFactorSetup(ctx.auth.getUserOrFail(), code))
  }

  async regenerateRecoveryCodes(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { reauthenticatedAt } = await this.deviceState(ctx)
    return ctx.serialize(await this.twoFactor.regenerateRecoveryCodes(actor, reauthenticatedAt))
  }

  async disableTwoFactor(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { reauthenticatedAt } = await this.deviceState(ctx)
    await this.twoFactor.disable(actor, reauthenticatedAt)
    return ctx.response.noContent()
  }

  /** A Passkey belongs to the site's address, so it is added there (API-21). */
  async passkeyBrowserUrl(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize({
      url: new URL(urlFor('settings.security.show'), env.get('APP_URL')).href,
    })
  }

  async destroyPasskey(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { reauthenticatedAt } = await this.deviceState(ctx)
    await this.passkeys.deletePasskey(actor, ctx.params.id, reauthenticatedAt)
    return ctx.response.noContent()
  }

  async revokeDevice(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const deviceId = await this.confirmedDevice(ctx)
    await this.devices.revokeDevice(actor, ctx.params.id, deviceId)
    return ctx.response.noContent()
  }

  async revokeOtherDevices(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.devices.revokeOtherDevices(actor, await this.confirmedDevice(ctx))
    return ctx.response.noContent()
  }

  /** Always the device of the token: no other one can be named (SCN-01). */
  async updateScreenControl(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { deviceId } = await this.deviceState(ctx)
    await this.devices.updateScreenControl(
      actor,
      deviceId,
      await ctx.request.validateUsing(updateScreenControlValidator)
    )
    return ctx.response.noContent()
  }

  async exportVaultKey(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.confirmedDevice(ctx)
    return sendVaultKey(ctx, await this.vaultKeys.exportBundle(actor))
  }

  async rotateVaultKey(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.confirmedDevice(ctx)
    const { reencryptFiles = false } = await ctx.request.validateUsing(rotateVaultKeyValidator)
    const { alreadyRotating, resumed } = await this.vaultKeys.rotate(actor, { reencryptFiles })
    ctx.response.status(202)
    return ctx.serialize({ alreadyRotating, resumed })
  }
}
