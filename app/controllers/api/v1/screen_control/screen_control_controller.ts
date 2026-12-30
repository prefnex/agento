import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'
import DeviceCommandTransformer from '#transformers/screen_control/device_command_transformer'
import ScreenControlSessionTransformer from '#transformers/screen_control/screen_control_session_transformer'
import { deviceCommandResultValidator } from '#validators/screen_control/device_command_validators'

/** Screen control from the controlled device. Always the device of the token (T306 DC-20). */
@inject()
export default class ScreenControlController {
  constructor(private sessions: ScreenControlSessionService) {}

  async show(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    const session = await this.sessions.forDevice(userId, deviceId)
    return ctx.serialize({
      session: session ? ScreenControlSessionTransformer.transform(session) : null,
    })
  }

  async pause(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    await this.sessions.pause(userId, deviceId, ctx.params.id)
    return ctx.response.noContent()
  }

  async resume(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    await this.sessions.resume(userId, deviceId, ctx.params.id)
    return ctx.response.noContent()
  }

  async stop(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    await this.sessions.stop(userId, deviceId, ctx.params.id)
    return ctx.response.noContent()
  }

  async takeCommand(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    const command = await this.sessions.takeCommand(userId, deviceId, ctx.params.id)
    return ctx.serialize(DeviceCommandTransformer.transform(command))
  }

  async answerCommand(ctx: HttpContext) {
    const { userId, deviceId } = await appActor(ctx)
    const result = await ctx.request.validateUsing(deviceCommandResultValidator)
    await this.sessions.answerCommand(userId, deviceId, ctx.params.id, result)
    return ctx.response.noContent()
  }
}
