import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-05, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 */
export interface AdminExtensionPage {
  key: string
  labelKey: string
  routeName: string
  /**
   * Route parameters for `routeName`, when the named route takes any
   * (additive, EXT-17; existing entries without it keep linking as before).
   */
  routeParams?: Record<string, string | number>
  icon: string
  section?: string
}

export default abstract class AdminExtensions {
  abstract pages(actor: Actor): Promise<readonly AdminExtensionPage[]>
}
