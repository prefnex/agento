import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import { EXPORT_FILE, streamTemporaryFile } from '#controllers/temporary_file'
import ThemeService from '#services/appearance/theme_service'
import DataExportService from '#services/privacy/data_export_service'
import ErasureService from '#services/privacy/erasure_service'
import SettingsDataService from '#services/settings/settings_data_service'
import {
  retentionUpdateValidator,
  updateAutoMemoryValidator,
} from '#validators/privacy/privacy_settings_validators'

@inject()
export default class PrivacySettingsController {
  constructor(
    private settings: SettingsDataService,
    private theme: ThemeService,
    private erasures: ErasureService,
    private dataExport: DataExportService
  ) {}

  async show(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(await this.settings.privacyData(ctx.auth.getUserOrFail()))
  }

  async updateAutoMemory(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { autoMemory } = await ctx.request.validateUsing(updateAutoMemoryValidator)
    await this.theme.setAutoMemory(actor, autoMemory)
    return ctx.response.noContent()
  }

  async updateRetention(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { retentionDays } = await ctx.request.validateUsing(
      retentionUpdateValidator(await this.erasures.retentionOptions())
    )
    await this.erasures.chooseRetention(actor, retentionDays, ctx.i18n.locale)
    return ctx.response.noContent()
  }

  /** A job builds the file; `export.state` of this screen says when it is ready. */
  async requestExport(ctx: HttpContext) {
    await this.dataExport.requestExport(await appActor(ctx))
    return ctx.response.status(202)
  }

  async downloadExport(ctx: HttpContext) {
    const { path, archiveKey } = await this.dataExport.consumeActiveDownload(await appActor(ctx))
    return streamTemporaryFile(ctx, path, EXPORT_FILE, () =>
      this.dataExport.deleteArchiveFile(archiveKey)
    )
  }
}
