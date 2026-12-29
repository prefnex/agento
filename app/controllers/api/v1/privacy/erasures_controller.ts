import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ErasureNotFoundException from '#exceptions/privacy/erasure_not_found_exception'
import InvalidErasureRequestException from '#exceptions/privacy/invalid_erasure_request_exception'
import ApiSignInService from '#services/account/api_sign_in_service'
import { currentDeviceId } from '#services/account/api_token_service'
import ErasureService from '#services/privacy/erasure_service'
import ErasurePreviewTransformer from '#transformers/privacy/erasure_preview_transformer'
import { createErasureValidator } from '#validators/privacy/erasure_validators'

/** Forgetting (P010): a preview of the exact set first, and nothing is deleted before the confirm. */
@inject()
export default class ErasuresController {
  constructor(
    private erasures: ErasureService,
    private signIn: ApiSignInService
  ) {}

  private reauthenticatedAt({ auth }: HttpContext) {
    return this.signIn.reauthenticatedAt(currentDeviceId(auth.getUserOrFail()))
  }

  async store(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const { scope, confirmationWord, ...target } =
      await ctx.request.validateUsing(createErasureValidator)
    const preview =
      scope === 'everything'
        ? await this.erasures.previewEverything(userId, confirmationWord ?? '', {
            locale: ctx.i18n.locale,
            reauthenticatedAtMs: await this.reauthenticatedAt(ctx),
          })
        : await this.erasures.createPendingPreview(userId, scope, target)
    ctx.response.status(201)
    return ctx.serialize({
      id: preview.deletionRequestId,
      preview: ErasurePreviewTransformer.transform(preview),
    })
  }

  async show(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const preview = await this.erasures.getPreviewForRequest(userId, ctx.params.id)
    return ctx.serialize({
      id: ctx.params.id,
      preview: ErasurePreviewTransformer.transform(preview),
    })
  }

  async confirm(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { scope, counts } = await this.erasures.confirmPending(actor, ctx.params.id, {
      reauthenticatedAtMs: await this.reauthenticatedAt(ctx),
    })
    return ctx.serialize({ scope, counts })
  }

  async cancel(ctx: HttpContext) {
    const { userId } = await appActor(ctx)
    const { outcome } = await this.erasures.cancelPending(userId, ctx.params.id)
    if (outcome === 'gone') {
      throw new ErasureNotFoundException()
    }
    if (outcome === 'already_applied') {
      throw new InvalidErasureRequestException()
    }
    return ctx.response.noContent()
  }
}
