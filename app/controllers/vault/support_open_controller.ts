import { Readable } from 'node:stream'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import VaultService from '#services/vault/vault_service'
import { supportOpenValidator } from '#validators/vault/vault_validators'

/**
 * VLT-05 support-open (K049): instance-admin only (the
 * `middleware.admin()` route gate), a reason is mandatory, and the
 * one decrypted download is recorded in the file owner's
 * user-visible activity log by the service. No other ops path to
 * file bytes exists.
 */
@inject()
export default class SupportOpenController {
  constructor(private vault: VaultService) {}

  async store(ctx: HttpContext) {
    const adminActor = { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
    const payload = await ctx.request.validateUsing(supportOpenValidator)
    const opened = await this.vault.openForSupport(
      adminActor,
      payload.userId,
      payload.fileId,
      payload.reason
    )
    ctx.response.header('content-type', opened.file.mimeType)
    ctx.response.header('content-length', String(opened.file.sizeBytes))
    ctx.response.header(
      'content-disposition',
      `attachment; filename="${opened.file.name.replaceAll('"', '')}"`
    )
    ctx.response.header('cache-control', 'private, no-store')
    return ctx.response.stream(Readable.from(opened.stream))
  }
}
