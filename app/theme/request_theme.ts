import type { ResolveThemeResult } from '#theme/resolve_theme'

/**
 * Per-request bridge from the Inertia middleware to the Edge layout:
 * `share()` resolves the three-layer theme asynchronously (database
 * reads), while the Edge global called from `inertia_layout.edge` is
 * synchronous. The middleware stashes the resolution keyed by the
 * request object; the Edge helper looks it up by the same object the
 * template passes in. Keyed weakly so entries die with the request.
 */
const resolutions = new WeakMap<object, ResolveThemeResult>()

export function stashThemeResolution(key: object, result: ResolveThemeResult): void {
  resolutions.set(key, result)
}

export function themeResolutionFor(key: unknown): ResolveThemeResult | null {
  if (!key || typeof key !== 'object') {
    return null
  }
  return resolutions.get(key) ?? null
}
