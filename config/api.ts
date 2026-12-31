import app from '@adonisjs/core/services/app'
import { appUrl } from '#config/app'
import type { HttpContext } from '@adonisjs/core/http'

/** The app's JSON API (T109). Inside `v1` only additions are allowed (API-05). */
export const API_PREFIX = '/api/v1'
export const API_VERSION = 'v1'

/**
 * Origins the app's web view sends (API-40): macOS, Linux and iOS use
 * `tauri://localhost`, Windows and Android `http://tauri.localhost`.
 * The Tauri dev server is allowed in development only.
 */
export const APP_ORIGINS = [
  'tauri://localhost',
  'http://tauri.localhost',
  ...(app.inDev ? ['http://localhost:1420'] : []),
]

/** Pages that may open a voice conversation: the site's own and the app's (T308 LVC-03). */
export function isVoiceOrigin(origin: string): boolean {
  return origin === new URL(appUrl).origin || APP_ORIGINS.includes(origin)
}

/** True for every path under the API, matched by a route or not. */
export function isApiRequest(ctx: Pick<HttpContext, 'request'>): boolean {
  const path = ctx.request.url()
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)
}
