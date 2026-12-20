import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import SpacePolicy from '#policies/space_policy'
import SpaceService from '#services/spaces/space_service'
import { pageMessages } from '#services/i18n/page_messages'
import SpaceTransformer from '#transformers/spaces/space_transformer'
import {
  addSpaceItemValidator,
  createSpaceValidator,
  removeSpaceItemValidator,
  updateSpaceValidator,
} from '#validators/spaces/space_validators'
/** Structural slice of the service's space row (controllers never import models, ARC-33). */
interface SpaceLike {
  id: string
  name: string
  description: string | null
  createdAt: { toISO(): string | null } | null
  updatedAt: { toISO(): string | null } | null
}

function toResource(space: SpaceLike, itemCount: number) {
  return {
    id: space.id,
    name: space.name,
    description: space.description,
    itemCount,
    createdAt: space.createdAt?.toISO() ?? null,
    updatedAt: space.updatedAt?.toISO() ?? null,
  }
}

/**
 * Spaces dashboard endpoints (K069, P023): owner-scoped grouping of
 * the user's existing things by reference (SPC-02/SPC-05). The
 * policy gates the account, the service enforces ownership (foreign
 * ids 404, foreign items refuse typed); mutations follow PRG back
 * like the other modules. The list/detail pages themselves are
 * K071 — these renders carry the props contract they will consume.
 */
@inject()
export default class SpacesController {
  constructor(private spaces: SpaceService) {}

  async index({ auth, bouncer, i18n, inertia }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const views = await this.spaces.listSpaceViews(user.id)
    return inertia.render('spaces/index', {
      spaces: views.map((view) =>
        new SpaceTransformer(toResource(view.space, view.itemCount)).toObject()
      ),
      ...pageMessages(i18n, 'spaces'),
    })
  }

  async show({ auth, bouncer, i18n, inertia, params }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const actor = { userId: user.id, via: 'dashboard' as const }
    const space = await this.spaces.getForUser(user.id, params.id)
    const descriptors = await this.spaces.descriptorsForSpace(actor, params.id)
    const candidates = await this.spaces.pickableItemsForSpace(actor, params.id)
    const views = await this.spaces.listSpaceViews(user.id)
    const itemCount = views.find((view) => view.space.id === space.id)?.itemCount ?? 0
    return inertia.render('spaces/show', {
      space: new SpaceTransformer({
        ...toResource(space, itemCount),
        items: descriptors,
        candidates,
      }).toObject(),
      ...pageMessages(i18n, 'spaces'),
    })
  }

  async store({ auth, bouncer, i18n, request, response, session }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(createSpaceValidator)
    await this.spaces.create({ userId: user.id, via: 'dashboard' }, payload)
    session.flash('success', i18n.t('spaces.created'))
    return response.redirect().back()
  }

  async update({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateSpaceValidator)
    await this.spaces.update({ userId: user.id, via: 'dashboard' }, params.id, payload)
    session.flash('success', i18n.t('spaces.updated'))
    return response.redirect().back()
  }

  async destroy({ auth, bouncer, i18n, params, response, session }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    await this.spaces.delete({ userId: user.id, via: 'dashboard' }, params.id)
    session.flash('success', i18n.t('spaces.deleted'))
    return response.redirect().back()
  }

  async addItem({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(addSpaceItemValidator)
    await this.spaces.addItem({ userId: user.id, via: 'dashboard' }, params.id, payload)
    session.flash('success', i18n.t('spaces.itemAdded'))
    return response.redirect().back()
  }

  /**
   * A new side chat in this space (K071): no conversations HTTP
   * surface creates side chats, so this minimal POST creates one
   * through the service and groups it, then lands on the chat.
   */
  async startSideChat({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const conversation = await this.spaces.startSideChat(
      { userId: user.id, via: 'dashboard' },
      params.id
    )
    return response.redirect().toRoute('chats.show', { id: conversation.id })
  }

  async removeItem({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(SpacePolicy).authorize('manageOwnSpaces')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(removeSpaceItemValidator)
    await this.spaces.removeItem({ userId: user.id, via: 'dashboard' }, params.id, payload)
    session.flash('success', i18n.t('spaces.itemRemoved'))
    return response.redirect().back()
  }
}
