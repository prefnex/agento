import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-17, EPG-01..03, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * A package enabled through `EXTENSIONS` (EXT-20) may contribute Inertia
 * pages, settings and contextual entries, plus `ar`/`en` translation files.
 * Pages are compiled into the single Inertia application at build time by
 * Vite from the package's `pages/` directory (EPG-01, EPG-02): a page file
 * `<root>/pages/<name>.tsx` is resolved under the Inertia component name
 * `extensions/<packageKey>/<name>`, where `<packageKey>` is the sanitized
 * package name. Routes and permission checks stay on the server (EPG-02):
 * an entry is only handed out for an actor the package admits. The
 * `AdminExtensions` contract (EXT-05) stays responsible for admin
 * navigation data; an `admin` entry here renders through the same admin
 * layout components (T104, T106).
 */
export type WebExtensionSection = 'admin' | 'settings' | 'contextual'

export type WebExtensionPage = {
  /** Stable identifier used by the generic extension-page route. */
  key: string
  /** Inertia component name, e.g. `extensions/<packageKey>/admin`. */
  component: string
  /** Named route the entry links to (WEB-21). */
  routeName: string
  /** Route parameters for `routeName`, when the route takes any. */
  routeParams?: Record<string, string | number>
  /** Translation key for the entry label, resolved from the page messages. */
  labelKey: string
  section: WebExtensionSection
  icon?: string
  /**
   * Minimum access the server requires before rendering the page:
   * `authenticated` (any signed-in user) or `admin` (instance admin,
   * IAM-10). Defaults to `authenticated` when absent.
   */
  access?: 'authenticated' | 'admin'
  /** Translation namespaces whose messages ride with the rendered page. */
  translationNamespaces?: string[]
}

/**
 * One on-disk translation source of an enabled package (EPG-02).
 * `directory` is the language root holding `<locale>/<namespace>.json`
 * files (the same layout as `resources/lang`), resolved against the
 * application root when relative.
 */
export interface WebExtensionTranslationSource {
  locale: string
  namespace: string
  directory: string
}

export default abstract class WebExtensions {
  /** Pages this package may render for `actor` (server-side gate, EPG-02). */
  abstract pages(actor: Actor): Promise<readonly WebExtensionPage[]>
  /** Settings entries shown beside the built-in settings sections. */
  abstract settingsEntries(actor: Actor): Promise<readonly WebExtensionPage[]>
  /** Contextual entries (in-page actions/links) for `actor`. */
  abstract contextualEntries(actor: Actor): Promise<readonly WebExtensionPage[]>
  /** Translation directories of the package, actor-independent. */
  abstract translationSources(): readonly WebExtensionTranslationSource[]
}
