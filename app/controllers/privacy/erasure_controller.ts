import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ErasureService from '#services/privacy/erasure_service'
import { pageMessages } from '#services/i18n/page_messages'
import ErasurePreviewTransformer from '#transformers/privacy/erasure_preview_transformer'
import { forgetFileValidator, forgetTopicValidator } from '#validators/privacy/erasure_validators'

/**
 * Dashboard forgetting (K046, P010 FGT-01..03, screens §3.8/§3.12):
 * item forget erases immediately behind the memory-page dialog;
 * topic/conversation/everything create a pending preview and land on
 * the confirm page listing the exact set (derived included, FGT-05)
 * before anything is deleted. Everything scope additionally requires
 * the K019 fresh re-auth window at preview AND confirm (the typed
 * confirmation word is K047's settings shell). File scope renders
 * the typed unavailable state honestly until K049's vault tables land.
 */
@inject()
export default class ErasureController {
  constructor(private erasures: ErasureService) {}

  /** Single memory, immediately (FGT-03): the memory page dialog posts here. */
  async forgetItem({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.erasures.eraseImmediate({ userId: user.id, via: 'dashboard' }, 'item', {
      memoryId: params.id,
    })
    return response.redirect().back()
  }

  /** Topic preview (memory page): resolve the set, land on confirm. */
  async forgetTopic({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(forgetTopicValidator)
    const preview = await this.erasures.createPendingPreview(user.id, 'topic', {
      topicText: payload.topicText,
    })
    if (!preview.deletionRequestId) {
      return response.redirect().back()
    }
    return response
      .redirect()
      .withQs(false)
      .toRoute('privacy.forgetPreview', { id: preview.deletionRequestId })
  }

  /** Conversation preview (chats page header action). */
  async forgetConversation({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const preview = await this.erasures.createPendingPreview(user.id, 'conversation', {
      conversationId: params.id,
    })
    if (!preview.deletionRequestId) {
      return response.redirect().back()
    }
    return response
      .redirect()
      .withQs(false)
      .toRoute('privacy.forgetPreview', { id: preview.deletionRequestId })
  }

  /** File preview: renders the confirm page (or its unavailable state). */
  async forgetFile({ auth, bouncer, i18n, inertia, request }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(forgetFileValidator)
    const preview = await this.erasures.createPendingPreview(user.id, 'file', {
      fileId: payload.fileId,
    })
    return inertia.render('privacy/forget_preview', {
      deletionRequestId: preview.deletionRequestId,
      preview: new ErasurePreviewTransformer(preview).toObject(),
      ...pageMessages(i18n, 'privacy'),
    })
  }

  /** Everything preview (K047 calls this): re-auth gated at creation. */
  async forgetEverything({ auth, bouncer, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const preview = await this.erasures.createPendingPreview(
      user.id,
      'everything',
      {},
      {
        reauthenticatedAtMs: session.get('reauthenticatedAt'),
      }
    )
    if (!preview.deletionRequestId) {
      return response.redirect().back()
    }
    return response
      .redirect()
      .withQs(false)
      .toRoute('privacy.forgetPreview', { id: preview.deletionRequestId })
  }

  /** The exact set, before anything is deleted (FGT-03/05). */
  async showPreview({ auth, bouncer, i18n, inertia, params }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const preview = await this.erasures.getPreviewForRequest(user.id, params.id)
    return inertia.render('privacy/forget_preview', {
      deletionRequestId: params.id,
      preview: new ErasurePreviewTransformer(preview).toObject(),
      ...pageMessages(i18n, 'privacy'),
    })
  }

  /**
   * Confirm: execute exactly the previewed set. R13+N1: card-initiated
   * confirms (posted from a chats page) redirect BACK there, like the
   * memory controller's back-redirects — EXCEPT conversation scope,
   * whose conversation no longer exists after a successful erase, so
   * those land on the chats index instead of a just-erased 404.
   * Preview-page confirms keep landing on the memory index.
   */
  async confirm({ auth, bouncer, params, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    const result = await this.erasures.confirmPending(
      { userId: user.id, via: 'dashboard' },
      params.id,
      {
        reauthenticatedAtMs: session.get('reauthenticatedAt'),
      }
    )
    if (result.scope === 'conversation') {
      return response.redirect().withQs(false).toRoute('chats.index')
    }
    const referer = request.header('referer') ?? ''
    if (referer.includes('/chats/')) {
      return response.redirect().back()
    }
    return response.redirect().withQs(false).toRoute('memory.index')
  }

  /** Cancel: drop the pending preview, erase nothing. */
  async cancel({ auth, bouncer, params, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const user = auth.getUserOrFail()
    await this.erasures.cancelPending(user.id, params.id)
    return response.redirect().back()
  }
}
