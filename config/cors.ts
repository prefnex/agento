import app from '@adonisjs/core/services/app'
import { defineConfig } from '@adonisjs/cors'
import { APP_ORIGINS, isApiRequest } from '#config/api'

/**
 * Configuration options to tweak the CORS policy. The following
 * options are documented on the official documentation website.
 *
 * https://docs.adonisjs.com/guides/security/cors
 */
const corsConfig = defineConfig({
  /**
   * Enable or disable CORS handling globally.
   */
  enabled: true,

  /**
   * The app's origins on the API, and nothing else there (T109 API-40).
   * The site allows every origin in development and none in production.
   */
  origin: (_, ctx) => (isApiRequest(ctx) ? APP_ORIGINS : app.inDev),

  /**
   * HTTP methods accepted for cross-origin requests.
   */
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],

  /**
   * Reflect request headers by default. Use a string array to restrict
   * allowed headers.
   */
  headers: true,

  /**
   * Response headers exposed to the browser. The app names a downloaded
   * file from `Content-Disposition`.
   */
  exposeHeaders: ['Retry-After', 'Content-Disposition'],

  /**
   * No cookies on cross-origin requests: the app sends its token in the
   * `Authorization` header (T109 API-10, API-40).
   */
  credentials: false,

  /**
   * Cache CORS preflight response for N seconds: the app asks before
   * every new address, and the answer never changes while it runs.
   */
  maxAge: 7200,
})

export default corsConfig
