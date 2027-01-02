import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

/**
 * Build-time discovery of enabled extension web assets (EPG-01..03, EXT-17).
 *
 * Pure `node:fs` logic shared by the Vite plugin (which compiles enabled
 * packages' Inertia pages into the single frontend application) and the
 * server i18n loader (which merges their `lang/<locale>/<namespace>.json`
 * files). With no package enabled in `EXTENSIONS` both discover nothing, so
 * the public build carries no extension import, asset or translation.
 *
 * A package contributes, by convention:
 * - every `.tsx` file under `pages/` — compiled under `extensions/<packageKey>/<name>`
 * - `lang/<locale>/<namespace>.json` — merged into the i18n manager
 *
 * The specifier is either a package name resolvable from the application
 * root or a path (relative, absolute or `file:` URL) to the package entry
 * file or its root directory.
 */

export const WEB_EXTENSIONS_VIRTUAL_ID = 'virtual:agento-web-extensions'
const RESOLVED_VIRTUAL_ID = '\0virtual:agento-web-extensions'

export interface ExtensionRoot {
  specifier: string
  /** Sanitized package name used as the Inertia component prefix. */
  key: string
  root: string
}

export interface DiscoveredExtensionPage {
  component: string
  file: string
}

export function parseExtensionSpecifiers(raw: string | undefined): string[] {
  if (!raw) return []
  const seen = new Set<string>()
  const specifiers: string[] = []
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    specifiers.push(trimmed)
  }
  return specifiers
}

export function sanitizeExtensionKey(raw: string): string {
  return raw
    .replace(/^@/, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
}

function packageNameAt(dir: string): string | null {
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) return null
  try {
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }
    return typeof parsed.name === 'string' && parsed.name ? parsed.name : null
  } catch {
    return null
  }
}

function rootForEntryFile(entryFile: string): string {
  let dir = dirname(resolve(entryFile))
  for (let depth = 0; depth < 8; depth++) {
    if (packageNameAt(dir) || existsSync(join(dir, 'pages')) || existsSync(join(dir, 'lang'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dirname(resolve(entryFile))
}

function isPathLike(specifier: string): boolean {
  return (
    specifier.startsWith('file:') ||
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    specifier.startsWith('/') ||
    /^[a-zA-Z]:[\\/]/.test(specifier)
  )
}

/**
 * Resolves one enabled specifier to its package root and component key.
 * Returns `null` when a bare specifier cannot be resolved from `baseDir`;
 * path specifiers always resolve (their pages/lang simply may not exist).
 */
export function resolveExtensionRoot(
  specifier: string,
  baseDir: string = process.cwd()
): ExtensionRoot | null {
  if (isPathLike(specifier) || existsSync(resolve(baseDir, specifier))) {
    const fsPath = specifier.startsWith('file:')
      ? fileURLToPath(specifier)
      : resolve(baseDir, specifier)
    const root =
      existsSync(fsPath) && statSync(fsPath).isDirectory() ? fsPath : rootForEntryFile(fsPath)
    return { specifier, key: sanitizeExtensionKey(basename(root)), root }
  }

  try {
    const requireFrom = createRequire(join(baseDir, 'package.json'))
    const entry = requireFrom.resolve(specifier)
    const root = rootForEntryFile(entry)
    const name = packageNameAt(root)
    if (name) return { specifier, key: sanitizeExtensionKey(name), root }
    const inModules = root.split(/[\\/]/)
    const modulesIndex = inModules.lastIndexOf('node_modules')
    if (modulesIndex >= 0 && inModules[modulesIndex + 1]) {
      const scoped = inModules[modulesIndex + 1].startsWith('@')
      const key = scoped
        ? `${inModules[modulesIndex + 1]}_${inModules[modulesIndex + 2] ?? ''}`
        : inModules[modulesIndex + 1]
      return { specifier, key: sanitizeExtensionKey(key), root }
    }
    return { specifier, key: sanitizeExtensionKey(specifier), root }
  } catch {
    return null
  }
}

export function resolveExtensionRoots(
  specifiers: readonly string[],
  baseDir: string = process.cwd()
): ExtensionRoot[] {
  const roots: ExtensionRoot[] = []
  for (const specifier of specifiers) {
    const resolved = resolveExtensionRoot(specifier, baseDir)
    if (resolved) roots.push(resolved)
  }
  return roots
}

function walkTsxPages(dir: string, out: string[]): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkTsxPages(full, out)
    else if (entry.isFile() && entry.name.endsWith('.tsx')) out.push(full)
  }
}

/** Discovers every `.tsx` page under a package root, sorted by component name. */
export function discoverExtensionPages(root: ExtensionRoot): DiscoveredExtensionPage[] {
  const pagesDir = join(root.root, 'pages')
  const files: string[] = []
  walkTsxPages(pagesDir, files)
  return files
    .map((file) => {
      const name = relative(pagesDir, file)
        .replaceAll('\\', '/')
        .replace(/\.tsx$/, '')
      return { component: `extensions/${root.key}/${name}`, file }
    })
    .sort((a, b) => a.component.localeCompare(b.component))
}

/** The conventional `lang/` directory of a package root, when present. */
export function extensionLangDirectory(root: ExtensionRoot): string | null {
  const langDir = join(root.root, 'lang')
  return existsSync(langDir) && statSync(langDir).isDirectory() ? langDir : null
}

/**
 * Vite plugin exposing the enabled packages' pages as the
 * `virtual:agento-web-extensions` module (EPG-01). The virtual module holds
 * only lazy loaders, so disabled packages contribute no import at all; the
 * application resolver falls back to it after the local pages.
 */
export function webExtensionsVitePlugin(options?: {
  specifiers?: readonly string[]
  baseDir?: string
}): Plugin {
  const specifiers = options?.specifiers ?? parseExtensionSpecifiers(process.env.EXTENSIONS)
  const baseDir = options?.baseDir ?? process.cwd()
  const roots = resolveExtensionRoots(specifiers, baseDir)
  const pages = roots.flatMap((root) => discoverExtensionPages(root))

  return {
    name: 'agento-web-extensions',
    resolveId(id) {
      if (id === WEB_EXTENSIONS_VIRTUAL_ID) return RESOLVED_VIRTUAL_ID
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_ID) return
      for (const root of roots) this.addWatchFile(join(root.root, 'pages'))
      const entries = pages
        .map(
          (page) =>
            `${JSON.stringify(page.component)}: () => import(${JSON.stringify(page.file.replaceAll('\\', '/'))})`
        )
        .join(',\n')
      return `export const extensionPages = {\n${entries}\n}\n`
    },
  }
}
