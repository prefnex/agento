import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig } from '@adonisjs/core/http'

/**
 * The app URL can be used in various places where you want to create absolute
 * URLs to your application. For example, when sending emails, images should
 * use absolute URLs.
 */
export const appUrl = env.get('APP_URL')

/**
 * Trusted proxies (SO-11): only the load balancer / reverse proxy in
 * front of the web process may supply `X-Forwarded-For`/`X-Forwarded-Proto`.
 * Unset trusts nobody, so a direct client cannot spoof its real address
 * for rate limiting or make links come out as `https`.
 */
export function resolveTrustProxy(raw: string | undefined): string[] | false {
  const proxies = raw
    ?.split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
  return proxies && proxies.length > 0 ? proxies : false
}

/**
 * The configuration settings used by the HTTP server
 */
export const http = defineConfig({
  trustProxy: resolveTrustProxy(env.get('TRUSTED_PROXIES')),
  /**
   * Generate a unique request id for each incoming request.
   * Useful to correlate logs and debug a request flow.
   */
  generateRequestId: true,

  /**
   * Allow HTTP method spoofing via the "_method" form/query parameter.
   * This lets HTML forms target PUT/PATCH/DELETE routes while still
   * submitting with POST.
   */
  allowMethodSpoofing: false,

  /**
   * Enabling async local storage will let you access HTTP context
   * from anywhere inside your application.
   */
  useAsyncLocalStorage: false,

  /**
   * How long an idle connection stays open. It must outlast the reverse
   * proxy's own limit (Caddy keeps one for 2 minutes), so the proxy is the
   * side that closes it. With Node's 5 seconds the server may close a
   * connection just as a request arrives on it, and that request is lost.
   */
  keepAliveTimeout: 130_000,

  router: {
    matcher: 'tree',
  },

  /**
   * Redirect configuration controls the behavior of
   * response.redirect().back() and query string forwarding.
   */
  redirect: {
    /**
     * Hosts trusted by `redirect().back()` besides the request's own `Host`.
     * A tunnel or reverse proxy may rewrite `Host`, so the public host from
     * `APP_URL` is always trusted. Otherwise every form would land on `/`.
     */
    allowedHosts: [new URL(appUrl).host],

    /**
     * When enabled, all redirects automatically carry over the current
     * request's query string parameters to the redirect destination.
     * Use withQs(false) to opt out for a specific redirect.
     */
    forwardQueryString: true,
  },

  /**
   * Manage cookies configuration. The settings for the session id cookie are
   * defined inside the "config/session.ts" file.
   */
  cookie: {
    /**
     * Restrict the cookie to a specific domain.
     * Keep empty to use the current host.
     */
    domain: '',

    /**
     * Restrict the cookie to a URL path. '/' means all routes.
     */
    path: '/',

    /**
     * Default lifetime for cookies managed by the HTTP layer.
     */
    maxAge: '2h',

    /**
     * Prevent JavaScript access to the cookie in the browser.
     */
    httpOnly: true,

    /**
     * Send cookies only over HTTPS in production.
     */
    secure: app.inProduction,

    /**
     * Cross-site policy for cookie sending.
     */
    sameSite: 'lax',
  },
})
