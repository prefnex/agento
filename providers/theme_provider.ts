import edge from 'edge.js'
import type { ApplicationService } from '@adonisjs/core/types'
import { resolveTheme } from '#theme/resolve_theme'

/**
 * Exposes `resolvedTheme(mode)` to Edge templates, so the root layout can
 * render the theme attributes and CSS variables on `<html>` from the same
 * server-side resolution the Inertia middleware shares (UI-13).
 */
export default class ThemeProvider {
  constructor(protected app: ApplicationService) {}

  boot(): void {
    edge.global('resolvedTheme', (mode?: unknown) => resolveTheme(mode))
  }
}
