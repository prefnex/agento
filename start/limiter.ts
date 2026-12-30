/*
|--------------------------------------------------------------------------
| Define HTTP limiters
|--------------------------------------------------------------------------
|
| Named rate limiters for authentication endpoints (IAM-20, IAM-21).
| The `limiter.define` method creates an HTTP middleware to apply rate
| limits on a route or a group of routes. Counters live in the store
| configured in config/limiter.ts (Redis by default).
|
*/

import limiter from '@adonisjs/limiter/services/main'
import type { HttpContext } from '@adonisjs/core/http'
import ApiSignInService from '#services/account/api_sign_in_service'

function normalizedEmail(ctx: HttpContext): string | null {
  const raw: unknown = ctx.request.input('email')
  if (typeof raw !== 'string') {
    return null
  }
  const email = raw.trim().toLowerCase()
  return email.length > 0 ? email : null
}

function authenticatedUserId(ctx: HttpContext): string {
  return ctx.auth.user?.id ?? 'anon'
}

/**
 * Failed sign-in attempts: 5 per 15 minutes per IP + email (IAM-21).
 */
export const authLoginLimiter = limiter.define('auth_login', (ctx) => {
  const email = normalizedEmail(ctx)
  const key = email ? `login:${ctx.request.ip()}:${email}` : `login:${ctx.request.ip()}`
  return limiter.allowRequests(5).every('15 minutes').usingKey(key)
})

/** The user behind a pending 2FA sign-in: from the session, or the API's challenge. */
async function pendingTwoFactorUserId(ctx: HttpContext): Promise<unknown> {
  if (ctx.session) {
    return ctx.session.get('pending2faUserId')
  }
  const challenge: unknown = ctx.request.input('challenge')
  if (typeof challenge !== 'string') {
    return null
  }
  const signIn = await ctx.containerResolver.make(ApiSignInService)
  return signIn.pendingUserId(challenge)
}

/**
 * Two-factor verification attempts: 5 per 15 minutes per IP + pending
 * user, counted together for the site and the API (T109 API-15).
 */
export const twoFactorLimiter = limiter.define('two_factor', async (ctx) => {
  const pendingUserId = await pendingTwoFactorUserId(ctx)
  const subject =
    typeof pendingUserId === 'string' && pendingUserId.length > 0
      ? pendingUserId
      : authenticatedUserId(ctx)
  return limiter.allowRequests(5).every('15 minutes').usingKey(`2fa:${ctx.request.ip()}:${subject}`)
})

/**
 * Re-authentication attempts: 5 per 15 minutes per IP + account (IAM-21).
 * Guards the password prompt that opens the IAM-14 freshness window.
 */
export const reauthLimiter = limiter.define('reauth', (ctx) => {
  return limiter
    .allowRequests(5)
    .every('15 minutes')
    .usingKey(`reauth:${ctx.request.ip()}:${authenticatedUserId(ctx)}`)
})

/**
 * Sign-up attempts: 5 per hour per IP.
 */
export const authSignupLimiter = limiter.define('auth_signup', (ctx) => {
  return limiter.allowRequests(5).every('1 hour').usingKey(`signup:${ctx.request.ip()}`)
})

/**
 * Password reset requests: 5 per hour per IP + email.
 */
export const passwordResetLimiter = limiter.define('password_reset', (ctx) => {
  const email = normalizedEmail(ctx)
  const key = email ? `reset:${ctx.request.ip()}:${email}` : `reset:${ctx.request.ip()}`
  return limiter.allowRequests(5).every('1 hour').usingKey(key)
})

/**
 * Email verification resend requests: 5 per hour per IP + account.
 */
export const emailVerificationResendLimiter = limiter.define('email_verification_resend', (ctx) => {
  return limiter
    .allowRequests(5)
    .every('1 hour')
    .usingKey(`verify_resend:${ctx.request.ip()}:${authenticatedUserId(ctx)}`)
})

/**
 * Channel link code attempts: 5 per hour per IP + account. Used by the
 * messaging integration flows in later phases (IAM-21).
 */
export const channelLinkCodeLimiter = limiter.define('channel_link_code', (ctx) => {
  return limiter
    .allowRequests(5)
    .every('1 hour')
    .usingKey(`link_code:${ctx.request.ip()}:${authenticatedUserId(ctx)}`)
})

/**
 * Inbound webhook calls: 120 per minute per IP. Webhooks arrive
 * unauthenticated from external providers (IAM-21).
 */
export const webhookLimiter = limiter.define('webhook', (ctx) => {
  return limiter.allowRequests(120).every('1 minute').usingKey(`webhook:${ctx.request.ip()}`)
})

/**
 * Telegram connection tests: 10 per minute per account (IAM-21). Each
 * test calls the Telegram API, so it is rate-limited like the other
 * outbound-call endpoints (K060).
 */
export const telegramTestLimiter = limiter.define('telegram_test', (ctx) => {
  return limiter
    .allowRequests(10)
    .every('1 minute')
    .usingKey(`telegram_test:${authenticatedUserId(ctx)}`)
})

/**
 * AI provider model-list sync (K081, IAM-21): 10 per minute per account.
 * Each fetch calls an external provider endpoint (or custom HTTPS URL).
 */
export const aiFetchModelsLimiter = limiter.define('ai_fetch_models', (ctx) => {
  return limiter
    .allowRequests(10)
    .every('1 minute')
    .usingKey(`ai_fetch_models:${authenticatedUserId(ctx)}`)
})

/**
 * Vault key export and rotation (K048, IAM-21): 10 per hour per account.
 * Export hands out the raw user key, so it stays tightly bounded even
 * for an authenticated session.
 */
export const vaultKeyLimiter = limiter.define('vault_key', (ctx) => {
  return limiter
    .allowRequests(10)
    .every('1 hour')
    .usingKey(`vault_key:${authenticatedUserId(ctx)}`)
})

/**
 * Vault uploads (K049, IAM-21): 30 per minute per account. The
 * per-file size cap and quota are enforced by the vault service
 * before anything streams to a backend (VLT-07).
 */
export const vaultUploadLimiter = limiter.define('vault_upload', (ctx) => {
  return limiter
    .allowRequests(30)
    .every('1 minute')
    .usingKey(`vault_upload:${authenticatedUserId(ctx)}`)
})

/**
 * Screen control commands and their results, from the device (T306 DC-20):
 * two requests a step, and a step takes seconds.
 */
export const deviceCommandLimiter = limiter.define('device_command', (ctx) => {
  return limiter
    .allowRequests(240)
    .every('1 minute')
    .usingKey(`device_command:${authenticatedUserId(ctx)}`)
})

/**
 * Assistant messages: 30 per minute per account (falling back to IP for
 * signed-out previews) (IAM-21).
 */
export const assistantMessageLimiter = limiter.define('assistant_message', (ctx) => {
  const subject = ctx.auth.user?.id ?? ctx.request.ip()
  return limiter.allowRequests(30).every('1 minute').usingKey(`assistant:${subject}`)
})
