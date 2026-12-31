import https from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import {
  assertSafeProviderUrl,
  UnsafeProviderUrlError,
  type GuardedFetchOptions,
} from '#contracts/provider_url'

export {
  UnsafeProviderUrlError,
  assertSafeProviderUrl,
  normalizeCustomProviderBaseUrl,
  type GuardedFetchOptions,
  type UnsafeProviderUrlReason,
} from '#contracts/provider_url'

const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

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

/**
 * A DNS lookup that always answers the address the SSRF guard just checked.
 * Node asks for every address at once (`all`) when it may try several, and
 * then expects a list.
 */
export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address) === 6 ? 6 : 4
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address, family }])
    } else {
      callback(null, address, family)
    }
  }
}

function performPinnedHttpsRequest(
  url: URL,
  pinnedAddress: string,
  method: string,
  headers: Record<string, string>,
  body: Buffer | undefined,
  signal: AbortSignal | undefined
): Promise<Response> {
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
        lookup: pinnedLookup(pinnedAddress),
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
    let source: FetchBody =
      init?.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : undefined)
    if (source instanceof FormData) {
      // Only the encoded form knows its boundary, which the header must name.
      const encoded = new Response(source)
      headers['content-type'] = encoded.headers.get('content-type') ?? ''
      source = await encoded.arrayBuffer()
    }
    let body = await toBufferBody(source)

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
