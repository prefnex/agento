import { createReadStream } from 'node:fs'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import { streamVaultFile } from '#controllers/vault/vault_responses'
import VaultFileRequiredException from '#exceptions/vault/vault_file_required_exception'
import { uploadedMimeType } from '#services/conversations/web_chat_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import VaultService from '#services/vault/vault_service'
import VaultTransferService from '#services/vault/vault_transfer_service'
import VaultFileTransformer from '#transformers/vault/vault_file_transformer'
import {
  moveVaultFileValidator,
  renameVaultFileValidator,
  transferVaultFileValidator,
  vaultUploadValidator,
} from '#validators/vault/vault_validators'

@inject()
export default class VaultFilesController {
  constructor(
    private vault: VaultService,
    private transfers: VaultTransferService,
    private understanding: FileUnderstandingService
  ) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { folderId } = await ctx.request.validateUsing(vaultUploadValidator)
    const file = ctx.request.file('file')
    if (!file?.tmpPath) {
      throw new VaultFileRequiredException()
    }
    const saved = await this.vault.upload(actor, {
      name: file.clientName,
      mimeType: uploadedMimeType(file),
      declaredSizeBytes: file.size,
      source: createReadStream(file.tmpPath),
      folderId: folderId ?? null,
    })
    ctx.response.status(201)
    return ctx.serialize(VaultFileTransformer.transform(saved))
  }

  async download(ctx: HttpContext) {
    const opened = await this.vault.download(await appActor(ctx), ctx.params.id)
    return streamVaultFile(ctx, opened, 'attachment')
  }

  async preview(ctx: HttpContext) {
    const opened = await this.vault.preview(await appActor(ctx), ctx.params.id)
    return streamVaultFile(ctx, opened, 'inline')
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { name } = await ctx.request.validateUsing(renameVaultFileValidator)
    await this.vault.renameFile(actor, ctx.params.id, name)
    return ctx.response.noContent()
  }

  async move(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { folderId } = await ctx.request.validateUsing(moveVaultFileValidator)
    await this.vault.moveFile(actor, ctx.params.id, folderId)
    return ctx.response.noContent()
  }

  /** To the trash, where it can be restored for 30 days. */
  async destroy(ctx: HttpContext) {
    await this.vault.trashFile(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async restore(ctx: HttpContext) {
    await this.vault.restoreFile(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async transfer(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { locationId } = await ctx.request.validateUsing(transferVaultFileValidator)
    await this.transfers.startTransfer(actor, { fileId: ctx.params.id, toLocationId: locationId })
    return ctx.response.status(202)
  }

  async retryUnderstanding(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.vault.getFile(actor, ctx.params.id)
    await this.understanding.enqueueUnderstanding(actor.userId, ctx.params.id)
    return ctx.response.status(202)
  }
}
