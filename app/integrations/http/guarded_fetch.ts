import https from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import {
  defaultHostnameLookup,
  isPublicAddress,
  resolvePublicAddresses,
  type HostnameLookupFn,
} from '#contracts/feed_source'

const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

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

type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]
type FetchHeaders = NonNullable<FetchInit>['headers']
type FetchBody = NonNullable<FetchInit>['body']

function toHeaderRecord(headers: FetchHeaders): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) {
    return out
  }
  const normalized = new Headers(headers)
  normalized.forEach((value, key) => {
    out[key] = value
  })
  return out
}

async function toBufferBody(body: FetchBody): Promise<Buffer | undefined> {
  if (body === null || body === undefined) {
    return undefined
  }
  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8')
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body)
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body)
  }
  const response = new Response(body)
  return Buffer.from(await response.arrayBuffer())
}

function performPinnedHttpsRequest(
  url: URL,
  pinnedAddress: string,
  method: string,
  headers: Record<string, string>,
  body: Buffer | undefined,
  signal: AbortSignal | undefined
): Promise<Response> {
  const family = isIP(pinnedAddress) === 6 ? 6 : 4

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        signal,
        // Pin DNS resolution to the address just verified by the SSRF guard
        // to eliminate DNS-rebinding TOCTOU between check and connect.
        lookup: (_hostname, _opts, callback) => {
          callback(null, pinnedAddress, family)
        },
      },
      (res) => {
        const resHeaders = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) {
            continue
          }
          if (Array.isArray(value)) {
            for (const entry of value) {
              resHeaders.append(key, entry)
            }
          } else {
            resHeaders.set(key, value)
          }
        }
        const status = res.statusCode ?? 502
        const nullBodyStatus = status === 204 || status === 205 || status === 304
        const webBody = nullBodyStatus
          ? null
          : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>)
        resolve(
          new Response(webBody, {
            status,
            statusText: res.statusMessage ?? '',
            headers: resHeaders,
          })
        )
      }
    )

    req.on('error', reject)
    if (body && body.length > 0) {
      req.write(body)
    }
    req.end()
  })
}

/**
 * Creates a `fetch`-compatible function for custom OpenAI-compatible
 * providers (K081, T300 AI-07): enforces HTTPS only, refuses URL
 * credentials, validates every DNS address as public, pins the socket
 * to the verified IP, re-checks every redirect hop, and preserves
 * streaming response bodies.
 */
export function createGuardedFetch(options: GuardedFetchOptions = {}): typeof fetch {
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS

  return async (input: FetchInput, init?: FetchInit): Promise<Response> => {
    let currentUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    let method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const headers = toHeaderRecord(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    )
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined
    let body = await toBufferBody(
      init?.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : undefined)
    )

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const { url, pinnedAddress } = await assertSafeProviderUrl(currentUrl, options)
      const response = await performPinnedHttpsRequest(
        url,
        pinnedAddress,
        method,
        headers,
        body,
        signal
      )

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response
      }

      const location = response.headers.get('location')
      if (!location) {
        return response
      }
      if (hop === maxRedirects) {
        await response.body?.cancel().catch(() => undefined)
        throw new UnsafeProviderUrlError('too_many_redirects')
      }

      await response.body?.cancel().catch(() => undefined)
      const nextUrl = new URL(location, url)
      // Re-validate the redirect target before issuing the next request.
      await assertSafeProviderUrl(nextUrl.toString(), options)
      currentUrl = nextUrl.toString()
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          method !== 'GET' &&
          method !== 'HEAD')
      ) {
        method = 'GET'
        body = undefined
        delete headers['content-length']
        delete headers['content-type']
      }
    }

    throw new UnsafeProviderUrlError('too_many_redirects')
  }
}
