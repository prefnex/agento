import {
  defaultHostnameLookup,
  isPublicAddress,
  resolvePublicAddresses,
  type HostnameLookupFn,
} from '#contracts/feed_source'

/**
 * Admin-typed AI provider URL checks (K081, T300 AI-07): pure
 * validation shared by the model catalog service and the guarded fetch
 * integration. A contract so services never import `app/integrations/`
 * (ARC-21); the fetch itself stays in `integrations/http/guarded_fetch`.
 */

export type UnsafeProviderUrlReason =
  'invalid_url' | 'non_https' | 'credentials' | 'non_public_address' | 'too_many_redirects'

/**
 * Typed error raised when a custom provider URL fails the SSRF guard
 * (K081, T300 AI-07). Never includes credentials or raw query strings.
 */
export class UnsafeProviderUrlError extends Error {
  readonly code = 'AI_UNSAFE_PROVIDER_URL'

  constructor(public reason: UnsafeProviderUrlReason) {
    super(`Unsafe provider URL rejected: ${reason}`)
    this.name = 'UnsafeProviderUrlError'
  }
}

export interface GuardedFetchOptions {
  lookupFn?: HostnameLookupFn
  isAllowed?: (ip: string) => boolean
  maxRedirects?: number
}

/** Validates and normalizes an admin-typed custom HTTPS base URL. */
export function normalizeCustomProviderBaseUrl(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new UnsafeProviderUrlError('invalid_url')
  }
  if (parsed.protocol !== 'https:') {
    throw new UnsafeProviderUrlError('non_https')
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeProviderUrlError('credentials')
  }
  parsed.hash = ''
  parsed.search = ''
  const normalized = parsed.toString()
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

/**
 * Parses a URL and verifies its protocol (`https:` only), absence of
 * credentials, and that every resolved IP passes the public-address
 * predicate. Returns the parsed URL and the first pinned IP address.
 */
export async function assertSafeProviderUrl(
  raw: string,
  options: GuardedFetchOptions = {}
): Promise<{ url: URL; pinnedAddress: string }> {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new UnsafeProviderUrlError('invalid_url')
  }
  if (parsed.protocol !== 'https:') {
    throw new UnsafeProviderUrlError('non_https')
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeProviderUrlError('credentials')
  }

  const lookupFn = options.lookupFn ?? defaultHostnameLookup
  const isAllowed = options.isAllowed ?? isPublicAddress

  let addresses: string[]
  try {
    addresses = await resolvePublicAddresses(parsed.hostname, lookupFn, isAllowed)
  } catch {
    throw new UnsafeProviderUrlError('non_public_address')
  }

  return { url: parsed, pinnedAddress: addresses[0] }
}
