import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ChannelLinkService from '#services/channels/channel_link_service'
import SettingsDataService from '#services/settings/settings_data_service'

@inject()
export default class ChannelSettingsController {
  constructor(
    private settings: SettingsDataService,
    private channelLinks: ChannelLinkService
  ) {}

  async show(ctx: HttpContext) {
    await appActor(ctx)
    const { telegramLinkCode, ...channels } = await this.settings.channelsData(
      ctx.auth.getUserOrFail()
    )
    return ctx.serialize(channels)
  }

  /** The code is in this answer only: the server keeps its hash (IAM-06). */
  async createLinkCode(ctx: HttpContext) {
    const { code, expiresAt } = await this.channelLinks.createLinkCode(await appActor(ctx))
    ctx.response.status(201)
    return ctx.serialize({ code, expiresAt: expiresAt.toISO() })
  }

  async destroy(ctx: HttpContext) {
    await this.channelLinks.unlinkChannelIdentity(await appActor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }
}
