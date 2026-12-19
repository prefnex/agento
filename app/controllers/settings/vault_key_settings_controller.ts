import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ReauthService from '#services/account/reauth_service'
import VaultKeyService from '#services/keys/vault_key_service'
import { rotateVaultKeyValidator } from '#validators/keys/vault_key_validators'
import VaultRotationInProgressException from '#exceptions/keys/vault_rotation_in_progress_exception'

/**
 * Settings → Security → vault key (K048, VLT-20/22/23): the secure
 * page actions for taking your key and replacing it. Both actions
 * require the K019 recent-reauth window (IAM-14), exactly like the
 * password/email changes on this page; the export is served as a
 * one-time download and never touches chat, email, or logs. There is
 * deliberately no chat tool for either action (VLT-22).
 */
@inject()
export default class VaultKeySettingsController {
  constructor(
    private vaultKeys: VaultKeyService,
    private reauth: ReauthService
  ) {}

  async exportBundle(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14: throws ReauthRequiredException, handled by the exception
    // handler (flash + redirect back) like the password change.
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    let bundle
    try {
      bundle = await this.vaultKeys.exportBundle({ userId: user.id, via: 'dashboard' })
    } catch (error) {
      if (error instanceof VaultRotationInProgressException) {
        ctx.session.flash('error', ctx.i18n.t('settings.security.vaultKey.rotationInProgress'))
        return ctx.response.redirect().back()
      }
      throw error
    }

    // One-time download of the crown jewels: never cacheable, never
    // indexable, and the body is the only place the key exists.
    return ctx.response
      .header('Content-Disposition', 'attachment; filename="agento-vault-key.json"')
      .header('Cache-Control', 'no-store')
      .header('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify(bundle, null, 2))
  }

  async rotate(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(rotateVaultKeyValidator)

    const result = await this.vaultKeys.rotate(
      { userId: user.id, via: 'dashboard' },
      { reencryptFiles: payload.reencryptFiles ?? false }
    )

    ctx.session.flash(
      'success',
      ctx.i18n.t(
        result.resumed
          ? 'settings.security.vaultKey.rotationResumed'
          : result.alreadyRotating
            ? 'settings.security.vaultKey.rotationAlreadyRunning'
            : 'settings.security.vaultKey.rotationStarted'
      )
    )
    return ctx.response.redirect().back()
  }
}
