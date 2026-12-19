import { createReadStream } from 'node:fs'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import ReauthService from '#services/account/reauth_service'
import ThemeService from '#services/appearance/theme_service'
import { pageMessages } from '#services/i18n/page_messages'
import DataExportService from '#services/privacy/data_export_service'
import ErasureService from '#services/privacy/erasure_service'
import {
  eraseEverythingValidator,
  retentionUpdateValidator,
  updateAutoMemoryValidator,
} from '#validators/privacy/privacy_settings_validators'
import InvalidEraseConfirmationException from '#exceptions/privacy/invalid_erase_confirmation_exception'
import InvalidRetentionChoiceException from '#exceptions/privacy/invalid_retention_choice_exception'

/**
 * Settings → Privacy & data (K047, screens §3.12): the shared
 * auto-save switch, the PRV-07 retention pick (validated
 * server-side against the instance options), the PRV-05 export
 * request/download, and the destructive erase-everything entry —
 * typed word (current locale) + fresh re-auth gate the K046
 * everything preview creation; K046's confirm endpoint is
 * unchanged. Thin controller: authorize, validate, delegate.
 */
@inject()
export default class PrivacySettingsController {
  constructor(
    private theme: ThemeService,
    private erasures: ErasureService,
    private dataExport: DataExportService,
    private reauth: ReauthService
  ) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'privacy',
    })
  }

  async updateAutoMemory({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateAutoMemoryValidator)
    await this.theme.setAutoMemory({ userId: user.id, via: 'dashboard' }, payload.autoMemory)
    return response.redirect().back()
  }

  async updateRetention({ auth, bouncer, i18n, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const options = await this.erasures.retentionOptions()
    const payload = await request.validateUsing(retentionUpdateValidator(options))
    // K047-R1: the Vine membership rule skips nulls, so the forever
    // pick is checked explicitly against the configured options.
    const retentionDays = payload.retentionDays ?? null
    if (!options.includes(retentionDays)) {
      throw new InvalidRetentionChoiceException(
        i18nManager.locale(i18n.locale).t('settings.privacy.retention.invalidChoice')
      )
    }
    await this.theme.setRetentionDays(
      { userId: user.id, via: 'dashboard' },
      payload.retentionDays ?? null
    )
    session.flash('success', i18nManager.locale(i18n.locale).t('settings.privacy.retention.saved'))
    return response.redirect().back()
  }

  async requestExport({ auth, bouncer, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.dataExport.requestExport({ userId: user.id, via: 'dashboard' })
    return response.redirect().back()
  }

  async downloadExport(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = ctx.auth.getUserOrFail()
    const { path, archiveKey } = await this.dataExport.consumeActiveDownload({
      userId: user.id,
      via: 'dashboard',
    })
    ctx.response.header('content-type', 'application/json')
    ctx.response.header('content-disposition', 'attachment; filename="agento-export.json"')
    ctx.response.header('cache-control', 'private, no-store')
    const stream = createReadStream(path)
    stream.once('end', () => {
      void this.dataExport.deleteArchiveFile(archiveKey)
    })
    stream.once('error', () => {
      void this.dataExport.deleteArchiveFile(archiveKey)
    })
    return ctx.response.stream(stream)
  }

  /**
   * Erase-everything entry: the typed word must match the current
   * locale's word exactly, re-auth must be fresh, then the K046
   * everything preview is created and the confirm page takes over.
   * Nothing is erased here.
   */
  async eraseEverything({ auth, bouncer, i18n, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(eraseEverythingValidator)
    const expected = i18nManager.locale(i18n.locale).t('settings.privacy.erase.word')
    if (payload.confirmationWord !== expected) {
      throw new InvalidEraseConfirmationException(
        i18nManager.locale(i18n.locale).t('settings.privacy.erase.invalidWord')
      )
    }
    this.reauth.assertFresh(session.get('reauthenticatedAt'))
    const preview = await this.erasures.createPendingPreview(
      user.id,
      'everything',
      {},
      { reauthenticatedAtMs: session.get('reauthenticatedAt') }
    )
    if (!preview.deletionRequestId) {
      return response.redirect().back()
    }
    return response
      .redirect()
      .withQs(false)
      .toRoute('privacy.forgetPreview', { id: preview.deletionRequestId })
  }
}
