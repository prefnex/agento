import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig, stores } from '@adonisjs/session'

/**
 * Derive the session cookie `secure` attribute (IAM-01).
 * An explicit `SESSION_SECURE_COOKIE` override always wins. Otherwise,
 * production deployments require `secure: true` for `https://` `APP_URL`
 * and allow `secure: false` for plain `http://` self-hosted `IP:PORT`
 * installs so login and CSRF continue working without a domain.
 */
export function resolveSecureCookie(options: {
  explicit?: boolean
  inProduction: boolean
  appUrl: string
}): boolean {
  if (options.explicit !== undefined) {
    return options.explicit
  }
  return options.inProduction ? options.appUrl.startsWith('https://') : false
}

const sessionConfig = defineConfig({
  /**
   * Enable or disable session support globally.
   */
  enabled: true,

  /**
   * Cookie name storing the session identifier.
   */
  cookieName: 'adonis-session',

  /**
   * When set to true, the session id cookie will be deleted
   * once the user closes the browser.
   */
  clearWithBrowser: false,

  /**
   * Define how long to keep the session data alive without
   * any activity.
   */
  age: '2h',

  /**
   * Configuration for session cookie and the
   * cookie store.
   */
  cookie: {
    /**
     * Restrict the cookie to a URL path. '/' means all routes.
     */
    path: '/',

    /**
     * Prevent JavaScript access to the cookie in the browser.
     */
    httpOnly: true,

    /**
     * Send cookies only over HTTPS in production (IAM-01).
     */
    secure: resolveSecureCookie({
      explicit: env.get('SESSION_SECURE_COOKIE'),
      inProduction: app.inProduction,
      appUrl: env.get('APP_URL'),
    }),

    /**
     * Cross-site policy for cookie sending.
     */
    sameSite: 'lax',
  },

  /**
   * The store to use. Make sure to validate the environment
   * variable in order to infer the store name without any
   * errors.
   */
  store: env.get('SESSION_DRIVER'),

  /**
   * List of configured stores. Refer documentation to see
   * list of available stores and their config.
   */
  stores: {
    /**
     * Store session data inside encrypted cookies.
     */
    cookie: stores.cookie(),

    /**
     * Store session data inside the configured database.
     */
    database: stores.database(),
  },
})

export default sessionConfig
