import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import SpacePolicy from '#policies/space_policy'
import type { Actor } from '#services/actor'
import SpaceService from '#services/spaces/space_service'
import SpaceTransformer, { toSpaceResource } from '#transformers/spaces/space_transformer'
import {
  addSpaceItemValidator,
  createSpaceValidator,
  removeSpaceItemValidator,
  updateSpaceValidator,
} from '#validators/spaces/space_validators'

@inject()
export default class SpacesController {
  constructor(private spaces: SpaceService) {}

  private async actor({ auth, bouncer }: HttpContext): Promise<Actor> {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    return { userId: auth.getUserOrFail().id, via: 'app' }
  }

  async index(ctx: HttpContext) {
    const { userId } = await this.actor(ctx)
    const views = await this.spaces.listSpaceViews(userId)
    return ctx.serialize(
      SpaceTransformer.transform(views.map((view) => toSpaceResource(view.space, view.itemCount)))
    )
  }

  async show(ctx: HttpContext) {
    const actor = await this.actor(ctx)
    const { id } = ctx.params
    const space = await this.spaces.getForUser(actor.userId, id)
    const items = await this.spaces.descriptorsForSpace(actor, id)
    const candidates = await this.spaces.pickableItemsForSpace(actor, id)
    return ctx.serialize({
      space: SpaceTransformer.transform(toSpaceResource(space, items.length)),
      items,
      candidates,
    })
  }

  async store(ctx: HttpContext) {
    const actor = await this.actor(ctx)
    const space = await this.spaces.create(
      actor,
      await ctx.request.validateUsing(createSpaceValidator)
    )
    ctx.response.status(201)
    return ctx.serialize({ id: space.id })
  }

  async update(ctx: HttpContext) {
    const actor = await this.actor(ctx)
    await this.spaces.update(
      actor,
      ctx.params.id,
      await ctx.request.validateUsing(updateSpaceValidator)
    )
    return ctx.response.noContent()
  }

  async destroy(ctx: HttpContext) {
    await this.spaces.delete(await this.actor(ctx), ctx.params.id)
    return ctx.response.noContent()
  }

  async addItem(ctx: HttpContext) {
    const actor = await this.actor(ctx)
    await this.spaces.addItem(
      actor,
      ctx.params.id,
      await ctx.request.validateUsing(addSpaceItemValidator)
    )
    return ctx.response.noContent()
  }

  async removeItem(ctx: HttpContext) {
    const actor = await this.actor(ctx)
    await this.spaces.removeItem(
      actor,
      ctx.params.id,
      await ctx.request.validateUsing(removeSpaceItemValidator)
    )
    return ctx.response.noContent()
  }

  /** A new side chat inside this space (SPC-03). */
  async startSideChat(ctx: HttpContext) {
    const { id } = await this.spaces.startSideChat(await this.actor(ctx), ctx.params.id)
    ctx.response.status(201)
    return ctx.serialize({ conversationId: id })
  }
}
