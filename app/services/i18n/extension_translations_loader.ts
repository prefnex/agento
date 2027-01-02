import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import app from '@adonisjs/core/services/app'
import type { Translations, TranslationsLoaderContract } from '@adonisjs/i18n/types'
import WebExtensions from '#contracts/extensions/web_extensions'
import extensionsConfig from '#config/extensions'
import {
  extensionLangDirectory,
  resolveExtensionRoots,
} from '#services/extensions/web_extension_sources'

function flattenInto(
  bag: Record<string, string>,
  prefix: string,
  value: Record<string, unknown>
): void {
  for (const [key, entry] of Object.entries(value)) {
    const flatKey = prefix ? `${prefix}.${key}` : key
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      flattenInto(bag, flatKey, entry as Record<string, unknown>)
    } else if (typeof entry === 'string') {
      bag[flatKey] = entry
    }
  }
}

function loadJsonDirectory(root: string, translations: Translations): void {
  if (!existsSync(root) || !statSync(root).isDirectory()) return
  for (const localeEntry of readdirSync(root, { withFileTypes: true })) {
    if (!localeEntry.isDirectory()) continue
    const locale = localeEntry.name
    const localeDir = join(root, locale)
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full)
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
          const namespacePath = relative(localeDir, full)
            .replaceAll('\\', '/')
            .replace(/\.json$/, '')
            .split('/')
            .join('.')
          const parsed = JSON.parse(readFileSync(full, 'utf8')) as Record<string, unknown>
          translations[locale] ??= {}
          flattenInto(translations[locale], namespacePath, parsed)
        }
      }
    }
    walk(localeDir)
  }
}

/**
 * Language roots contributed by enabled packages (EPG-02, EXT-17): the
 * conventional `<root>/lang` of every `EXTENSIONS` package, plus any roots
 * the bound `WebExtensions` implementation declares. Empty when no package
 * is enabled, so the default locales carry core messages only.
 */
export async function extensionTranslationDirectories(): Promise<string[]> {
  const directories = new Set<string>()
  const appRoot = app.appRoot ? fileURLToPath(app.appRoot) : process.cwd()

  for (const root of resolveExtensionRoots(extensionsConfig.packages, appRoot)) {
    const langDir = extensionLangDirectory(root)
    if (langDir) directories.add(resolve(langDir))
  }

  try {
    const webExtensions = await app.container.make(WebExtensions)
    for (const source of webExtensions.translationSources()) {
      const resolved = resolve(appRoot, source.directory)
      const root = basename(resolved) === source.locale ? dirname(resolved) : resolved
      directories.add(resolve(root))
    }
  } catch {
    // No `WebExtensions` binding yet (early boot): filesystem convention above still applies.
  }

  return [...directories]
}

/**
 * I18n loader merging enabled packages' `lang/<locale>/<namespace>.json`
 * files into the same manager the core loader feeds (EPG-02), so both
 * locales resolve extension keys after a hard reload.
 */
export default class ExtensionTranslationsLoader implements TranslationsLoaderContract {
  async load(): Promise<Translations> {
    const translations: Translations = {}
    for (const directory of await extensionTranslationDirectories()) {
      loadJsonDirectory(directory, translations)
    }
    return translations
  }
}
