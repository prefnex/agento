import { inject } from '@adonisjs/core'
import { Exception } from '@adonisjs/core/exceptions'
import type { HttpContext } from '@adonisjs/core/http'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import WebExtensions, { type WebExtensionPage } from '#contracts/extensions/web_extensions'
import AdminPolicy from '#policies/admin_policy'
import { pageMessages } from '#services/i18n/page_messages'

/**
 * Renders an enabled package's Inertia page by key (EPG-02, EXT-17).
 *
 * The route is generic on purpose: the package contributes the page
 * component, its translations and its access rule through `WebExtensions`,
 * and this controller is the server-side gate. An unknown key — including
 * a page the package does not hand out for this actor, or any key when no
 * package is enabled — is refused with 404, and an `admin` entry
 * additionally requires instance-admin (`AdminPolicy.manageInstance`,
 * IAM-10) before anything renders. Signed-in access is enforced by the
 * route's auth middleware group.
 */
@inject()
export default class WebExtensionPageController {
  constructor(
    private webExtensions: WebExtensions,
    private adminExtensions: AdminExtensions
  ) {}

  async show(ctx: HttpContext) {
    const user = ctx.auth.getUserOrFail()
    const actor = { userId: user.id, via: 'dashboard' as const }
    const key = ctx.params.key as string

    const candidates: readonly WebExtensionPage[] = [
      ...(await this.webExtensions.pages(actor)),
      ...(await this.webExtensions.settingsEntries(actor)),
      ...(await this.webExtensions.contextualEntries(actor)),
    ]
    const entry = candidates.find((candidate) => candidate.key === key)
    if (!entry) {
      throw new Exception('Not found.', { code: 'E_NOT_FOUND', status: 404 })
    }

    if (entry.access === 'admin' || entry.section === 'admin') {
      const allowed = await ctx.bouncer.with(AdminPolicy).allows('manageInstance')
      if (!allowed) {
        throw new Exception('Not found.', { code: 'E_NOT_FOUND', status: 404 })
      }
    }

    const namespaces = new Set<string>(entry.translationNamespaces ?? [])
    namespaces.add(entry.labelKey.split('.')[0])
    const merged: Record<string, string> = {}
    for (const namespace of namespaces) {
      Object.assign(merged, pageMessages(ctx.i18n, namespace).pageMessages)
    }

    const adminActor = { userId: user.id, via: 'admin' as const }
    const rawAdminPages = await this.adminExtensions.pages(adminActor)
    const extensionPages = rawAdminPages.map((page) => ({
      ...page,
    }))

    const renderDynamicPage = ctx.inertia.render.bind(ctx.inertia) as unknown as (
      component: string,
      props: Record<string, unknown>
    ) => Promise<string>

    return renderDynamicPage(entry.component, {
      pageMessages: merged,
      extensionKey: entry.key,
      extensionLabelKey: entry.labelKey,
      extensionPages,
    })
  }
}
