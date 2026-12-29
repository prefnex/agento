import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import { streamTemporaryFile, VAULT_ARCHIVE } from '#controllers/temporary_file'
import ThemeService from '#services/appearance/theme_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import StorageLocationService from '#services/vault/storage_location_service'
import VaultService from '#services/vault/vault_service'
import VaultTransferService from '#services/vault/vault_transfer_service'
import VaultFileTransformer from '#transformers/vault/vault_file_transformer'
import VaultFolderTransformer from '#transformers/vault/vault_folder_transformer'
import {
  appDeepSearchValidator,
  createStorageLocationValidator,
  disconnectStorageLocationValidator,
  vaultIndexQueryValidator,
} from '#validators/vault/vault_validators'

/** The vault screen, its storage locations, and "download all". */
@inject()
export default class VaultController {
  constructor(
    private vault: VaultService,
    private locations: StorageLocationService,
    private transfers: VaultTransferService,
    private understanding: FileUnderstandingService,
    private theme: ThemeService
  ) {}

  async show(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { folderId, type, q, view } = await ctx.request.validateUsing(vaultIndexQueryValidator, {
      data: ctx.request.qs(),
    })
    const [files, folders, usage] = await Promise.all([
      this.vault.listFiles(actor, {
        folderId: folderId ?? null,
        mediaKind: type && type !== 'generated' ? type : null,
        origin: type === 'generated' ? 'generated' : null,
        search: q ?? null,
        trashed: view === 'trash',
      }),
      this.vault.listFolders(actor),
      this.vault.usageFor(actor),
    ])
    return ctx.serialize({
      files: VaultFileTransformer.transform(files),
      folders: VaultFolderTransformer.transform(folders),
      locations: await this.locations.listLocations(actor),
      oauthSecrets: await this.locations.oauthSecretOptions(actor),
      activeTransfer: await this.transfers.activeTransfer(actor),
      latestTransfer: await this.transfers.latestTransfer(actor),
      storageName: await this.vault.currentBackendName(),
      usedBytes: usage.usedBytes,
      quotaBytes: usage.quotaBytes,
      maxFileSizeBytes: await this.vault.maxFileSizeBytes(),
      deepFileSearch: await this.theme.isDeepFileSearchEnabled(actor.userId),
    })
  }

  async storeLocation(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const secrets = await ctx.request.validateUsing(createStorageLocationValidator)
    const location = await this.locations.createExternalLocation(actor, secrets)
    ctx.response.status(201)
    return ctx.serialize(location)
  }

  async setDefaultLocation(ctx: HttpContext) {
    await this.locations.setDefaultLocation(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async disconnectLocation(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { mode } = await ctx.request.validateUsing(disconnectStorageLocationValidator)
    await this.locations.disconnectLocation(actor, ctx.params.id, mode)
    return ctx.response.noContent()
  }

  async resumeTransfer(ctx: HttpContext) {
    await this.transfers.resumeTransfer(await appActor(ctx), ctx.params.id)
    return ctx.response.status(202)
  }

  async updateDeepSearch(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { enabled } = await ctx.request.validateUsing(appDeepSearchValidator)
    await this.understanding.setDeepFileSearch(actor, enabled)
    return ctx.response.noContent()
  }

  /** The archive is built by a job; the app asks for its status until it is ready. */
  async requestDownloadAll(ctx: HttpContext) {
    const { token, expiresAt } = await this.vault.requestDownloadAll(await appActor(ctx))
    ctx.response.status(202)
    return ctx.serialize({ token, expiresAt: expiresAt.toISO() })
  }

  async downloadAllStatus(ctx: HttpContext) {
    const actor = await appActor(ctx)
    return ctx.serialize({ status: await this.vault.downloadAllStatus(actor, ctx.params.token) })
  }

  async downloadAll(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { path, archiveKey } = await this.vault.consumeDownloadAll(actor, ctx.params.token)
    return streamTemporaryFile(ctx, path, VAULT_ARCHIVE, () =>
      this.vault.deleteArchiveFile(archiveKey)
    )
  }
}
