import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import VaultService from '#services/vault/vault_service'
import VaultFolderTransformer from '#transformers/vault/vault_folder_transformer'
import {
  createVaultFolderValidator,
  moveVaultFolderValidator,
  renameVaultFolderValidator,
} from '#validators/vault/vault_validators'

@inject()
export default class VaultFoldersController {
  constructor(private vault: VaultService) {}

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const folder = await ctx.request.validateUsing(createVaultFolderValidator)
    ctx.response.status(201)
    return ctx.serialize(
      VaultFolderTransformer.transform(await this.vault.createFolder(actor, folder))
    )
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { name } = await ctx.request.validateUsing(renameVaultFolderValidator)
    await this.vault.renameFolder(actor, ctx.params.id, name)
    return ctx.response.noContent()
  }

  async move(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { parentId } = await ctx.request.validateUsing(moveVaultFolderValidator)
    await this.vault.moveFolder(actor, ctx.params.id, parentId)
    return ctx.response.noContent()
  }

  async destroy(ctx: HttpContext) {
    await this.vault.deleteFolder(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
