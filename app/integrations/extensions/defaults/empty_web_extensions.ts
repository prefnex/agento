import type { Actor } from '#services/actor'
import WebExtensions, {
  type WebExtensionPage,
  type WebExtensionTranslationSource,
} from '#contracts/extensions/web_extensions'

/**
 * Default `WebExtensions` implementation (EXT-17, EPG-01): contributes no
 * pages, entries or translations, so a build without extensions imports no
 * extension asset.
 */
export default class EmptyWebExtensions extends WebExtensions {
  async pages(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return []
  }

  async settingsEntries(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return []
  }

  async contextualEntries(_actor: Actor): Promise<readonly WebExtensionPage[]> {
    return []
  }

  translationSources(): readonly WebExtensionTranslationSource[] {
    return []
  }
}
