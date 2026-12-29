import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import UserSecretService from '#services/secrets/user_secret_service'
import SettingsDataService from '#services/settings/settings_data_service'
import {
  createUserSecretValidator,
  rotateUserSecretValidator,
} from '#validators/secrets/secret_validators'

/** A secret's value comes in and never goes out (SCR-05). */
@inject()
export default class SecretsController {
  constructor(
    private settings: SettingsDataService,
    private secrets: UserSecretService
  ) {}

  async index(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(await this.settings.secretsData(ctx.auth.getUserOrFail()))
  }

  async store(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.secrets.createFromForm(
      actor,
      await ctx.request.validateUsing(createUserSecretValidator)
    )
    return ctx.response.status(201)
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { value } = await ctx.request.validateUsing(rotateUserSecretValidator)
    await this.secrets.rotateValue(actor, ctx.params.id, value)
    return ctx.response.noContent()
  }

  async destroy(ctx: HttpContext) {
    await this.secrets.delete(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
