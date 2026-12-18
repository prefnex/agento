import edge from 'edge.js'
import type { ApplicationService } from '@adonisjs/core/types'
import { resolveTheme } from '#theme/resolve_theme'
import { themeResolutionFor } from '#theme/request_theme'

interface CookieRequest {
  plainCookie?: (name: string, options?: Record<string, unknown>) => unknown
}

function requestCookieMode(input: unknown): unknown {
  if (input && typeof input === 'object' && 'plainCookie' in input) {
    const request = input as CookieRequest
    return request.plainCookie?.('app_theme', { defaultValue: 'system', encoded: false })
  }
  return input
}

/**
 * Exposes `resolvedTheme(request)` to Edge templates, so the root layout
 * can render the theme attributes and CSS variables on `<html>` from the
 * same server-side resolution the Inertia middleware shares (UI-13).
 * The middleware resolves the three layers asynchronously and stashes
 * the result keyed by the request; templates without a stash (early
 * errors) fall back to the synchronous cookie-only resolution.
 */
export default class ThemeProvider {
  constructor(protected app: ApplicationService) {}

  boot(): void {
    edge.global('resolvedTheme', (input?: unknown) => {
      return themeResolutionFor(input) ?? resolveTheme(requestCookieMode(input))
    })
  }
}
