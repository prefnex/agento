import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import { pageMessages } from '#services/i18n/page_messages'
import ThemeService from '#services/appearance/theme_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import VaultService, { type VaultOpenedFile } from '#services/vault/vault_service'
import StorageLocationService from '#services/vault/storage_location_service'
import VaultTransferService from '#services/vault/vault_transfer_service'
import VaultFileTransformer from '#transformers/vault/vault_file_transformer'
import VaultFolderTransformer from '#transformers/vault/vault_folder_transformer'
import {
  createStorageLocationValidator,
  createVaultFolderValidator,
  disconnectStorageLocationValidator,
  moveVaultFileValidator,
  moveVaultFolderValidator,
  renameVaultFileValidator,
  renameVaultFolderValidator,
  transferVaultFileValidator,
  updateDeepSearchValidator,
  vaultIndexQueryValidator,
  vaultUploadValidator,
} from '#validators/vault/vault_validators'

function actorOf(ctx: HttpContext) {
  return { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' as const }
}

function streamOpened(
  ctx: HttpContext,
  opened: VaultOpenedFile,
  disposition: 'attachment' | 'inline'
) {
  const { file, stream } = opened
  const filename = encodeURIComponent(file.name)
  ctx.response.header('content-type', file.mimeType)
  ctx.response.header('content-length', String(file.sizeBytes))
  ctx.response.header(
    'content-disposition',
    `${disposition}; filename="${file.name.replaceAll('"', '')}"; filename*=UTF-8''${filename}`
  )
  ctx.response.header('cache-control', 'private, no-store')
  return ctx.response.stream(Readable.from(stream))
}

/**
 * The vault dashboard (K049, screens §3.9) and its file operations:
 * validate, authorize own-account, call the vault service, stream
 * or redirect. Downloads are decrypt-on-read streams — no signed
 * URLs, no location ever reaches the browser (VLT-13).
 */
@inject()
export default class VaultController {
  constructor(
    private vault: VaultService,
    private locations: StorageLocationService,
    private transfers: VaultTransferService,
    private understanding: FileUnderstandingService,
    private theme: ThemeService
  ) {}

  async index(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const actor = actorOf(ctx)
    const query = await ctx.request.validateUsing(vaultIndexQueryValidator, {
      data: ctx.request.qs(),
    })

    const trashed = query.view === 'trash'
    const files = await this.vault.listFiles(actor, {
      folderId: query.folderId ?? null,
      mediaKind: query.type && query.type !== 'generated' ? query.type : null,
      origin: query.type === 'generated' ? 'generated' : null,
      search: query.q ?? null,
      trashed,
    })
    const folders = await this.vault.listFolders(actor)
    const usage = await this.vault.usageFor(actor)
    const downloadAll = query.downloadAll
      ? {
          token: query.downloadAll,
          status: await this.vault.downloadAllStatus(actor, query.downloadAll),
        }
      : null

    return ctx.inertia.render('vault/index', {
      files: files.map((file) => new VaultFileTransformer(file).toObject()),
      folders: folders.map((folder) => new VaultFolderTransformer(folder).toObject()),
      locations: await this.locations.listLocations(actor),
      oauthSecrets: await this.locations.oauthSecretOptions(actor),
      activeTransfer: await this.transfers.activeTransfer(actor),
      latestTransfer: await this.transfers.latestTransfer(actor),
      usedBytes: usage.usedBytes,
      quotaBytes: usage.quotaBytes,
      currentBackendName: await this.vault.currentBackendName(),
      selectedFolderId: query.folderId ?? null,
      selectedType: query.type ?? null,
      search: query.q ?? null,
      view: trashed ? 'trash' : 'files',
      downloadAll,
      deepFileSearch: await this.theme.isDeepFileSearchEnabled(actor.userId),
      ...pageMessages(ctx.i18n, 'vault'),
    })
  }

  async upload(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const actor = actorOf(ctx)
    const payload = await ctx.request.validateUsing(vaultUploadValidator)
    const file = ctx.request.file('file')
    if (!file || !file.tmpPath) {
      return ctx.response.abort('A file is required.', 422)
    }
    await this.vault.upload(actor, {
      name: file.clientName,
      mimeType: file.type || 'application/octet-stream',
      declaredSizeBytes: file.size,
      source: createReadStream(file.tmpPath),
      folderId: payload.folderId ?? null,
    })
    return ctx.response.redirect().back()
  }

  async download(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const opened = await this.vault.download(actorOf(ctx), ctx.params.id)
    return streamOpened(ctx, opened, 'attachment')
  }

  async preview(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const opened = await this.vault.preview(actorOf(ctx), ctx.params.id)
    return streamOpened(ctx, opened, 'inline')
  }

  async renameFile(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(renameVaultFileValidator)
    await this.vault.renameFile(actorOf(ctx), ctx.params.id, payload.name)
    return ctx.response.redirect().back()
  }

  async moveFile(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(moveVaultFileValidator)
    await this.vault.moveFile(actorOf(ctx), ctx.params.id, payload.folderId)
    return ctx.response.redirect().back()
  }

  async trashFile(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.vault.trashFile(actorOf(ctx), ctx.params.id)
    return ctx.response.redirect().back()
  }

  async restoreFile(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.vault.restoreFile(actorOf(ctx), ctx.params.id)
    return ctx.response.redirect().back()
  }

  async storeFolder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(createVaultFolderValidator)
    await this.vault.createFolder(actorOf(ctx), {
      name: payload.name,
      parentId: payload.parentId ?? null,
    })
    return ctx.response.redirect().back()
  }

  async renameFolder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(renameVaultFolderValidator)
    await this.vault.renameFolder(actorOf(ctx), ctx.params.id, payload.name)
    return ctx.response.redirect().back()
  }

  async moveFolder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(moveVaultFolderValidator)
    await this.vault.moveFolder(actorOf(ctx), ctx.params.id, payload.parentId)
    return ctx.response.redirect().back()
  }

  async destroyFolder(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.vault.deleteFolder(actorOf(ctx), ctx.params.id)
    return ctx.response.redirect().back()
  }

  async requestDownloadAll(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { token } = await this.vault.requestDownloadAll(actorOf(ctx))
    return ctx.response.redirect(`/vault?downloadAll=${encodeURIComponent(token)}`)
  }

  /** K050: create a Drive location from an existing oauth secret pair. */
  async storeLocation(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(createStorageLocationValidator)
    await this.locations.createExternalLocation(actorOf(ctx), payload)
    return ctx.response.redirect().back()
  }

  /** K050/VLT-12: switch the default location (new files only). */
  async setDefaultLocation(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.locations.setDefaultLocation(actorOf(ctx), ctx.params.id)
    return ctx.response.redirect().back()
  }

  /** K050/VLT-16: disconnect with move-all or abandon. */
  async disconnectLocation(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(disconnectStorageLocationValidator)
    await this.locations.disconnectLocation(actorOf(ctx), ctx.params.id, payload.mode)
    return ctx.response.redirect().back()
  }

  /** K050: move one file to another location (the sheet's picker). */
  async transferFile(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const payload = await ctx.request.validateUsing(transferVaultFileValidator)
    await this.transfers.startTransfer(actorOf(ctx), {
      fileId: ctx.params.id,
      toLocationId: payload.locationId,
    })
    return ctx.response.redirect().back()
  }

  /** K050: resume a failed transfer. */
  async resumeTransfer(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.transfers.resumeTransfer(actorOf(ctx), ctx.params.id)
    return ctx.response.redirect().back()
  }

  /** K051: re-run understanding for one own file (failed state retry). */
  async retryUnderstanding(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const actor = actorOf(ctx)
    await this.vault.getFile(actor, ctx.params.id)
    await this.understanding.enqueueUnderstanding(actor.userId, ctx.params.id)
    return ctx.response.redirect().back()
  }

  /** K051 ENC-42: flip the deep-file-search preference. */
  async updateDeepSearch(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const actor = actorOf(ctx)
    const payload = await ctx.request.validateUsing(updateDeepSearchValidator)
    // K051 R3: absent field ⇒ false, explicitly (validator defaults
    // it; the comparison keeps the contract obvious at the call site).
    await this.understanding.setDeepFileSearch(actor, payload.enabled === true)
    return ctx.response.redirect().back()
  }

  async consumeDownloadAll(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { path, archiveKey } = await this.vault.consumeDownloadAll(actorOf(ctx), ctx.params.token)
    ctx.response.header('content-type', 'application/zip')
    ctx.response.header('content-disposition', 'attachment; filename="vault-files.zip"')
    ctx.response.header('cache-control', 'private, no-store')
    const stream = createReadStream(path)
    stream.once('end', () => {
      void this.vault.deleteArchiveFile(archiveKey)
    })
    stream.once('error', () => {
      void this.vault.deleteArchiveFile(archiveKey)
    })
    return ctx.response.stream(stream)
  }
}
