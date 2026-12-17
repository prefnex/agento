import type { Actor } from '#services/actor'
import AdminExtensions, { type AdminExtensionPage } from '#contracts/extensions/admin_extensions'

/**
 * Default `AdminExtensions` implementation (EXT-05, K010-Q1): registers no
 * extra admin pages.
 */
export default class EmptyAdminExtensions extends AdminExtensions {
  async pages(_actor: Actor): Promise<readonly AdminExtensionPage[]> {
    return []
  }
}
