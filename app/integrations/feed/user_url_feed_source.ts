import { request as httpRequest, type ClientRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import FeedSource, {
  cleanFeedUrl,
  defaultHostnameLookup,
  isPublicAddress,
  parseSourceUrl,
  resolvePublicAddresses,
  type FeedCandidate,
  type FeedSourceConfig,
  type HostnameLookupFn,
} from '#contracts/feed_source'

export {
  cleanFeedUrl,
  dedupeHashForUrl,
  isPrivateAddress,
  parseSourceUrl,
  resolvePublicAddresses,
  validateSourceUrl,
} from '#contracts/feed_source'

/**
 * User-URL feed source (K058-Q1 = C): fetches exactly the URLs
 * the user listed — RSS/Atom/RDF parsed directly, plain pages
 * reduced to title + bounded text excerpt (no JS execution, no
 * link following). No XML/HTML library is a direct dependency
 * (`@xmldom/xmldom` exists only transitively), so parsing is a
 * small hand-rolled bounded extractor over at most
 * `MAX_BODY_BYTES` of text.
 *
 * SSRF guard (load-bearing): http/https only, no URL credentials,
 * loopback/private/link-local/reserved ranges refused both at
 * save-time validation (`validateSourceUrl`) and at fetch time —
 * the hostname is resolved, EVERY returned address is checked,
 * and the connection is pinned to a verified address (Host
 * header / TLS servername carry the original hostname). Redirect
 * hops re-run the full guard. Hard size/time caps bound every
 * fetch.
 */

export const FEED_FETCH_TIMEOUT_MS = 10_000
export const FEED_FETCH_MAX_BYTES = 1_000_000
export const FEED_FETCH_MAX_REDIRECTS = 3
export const FEED_MAX_ITEMS_PER_SOURCE = 50
export const FEED_SUMMARY_MAX_CHARS = 600
export const FEED_TITLE_MAX_CHARS = 300

export interface UserUrlFeedSourceOptions {
  /** Test seam: resolve hostnames through this instead of DNS. */
  lookupFn?: (hostname: string) => Promise<string[]>
  /**
   * Test seam ONLY (local stub-server specs): replace the
   * production address predicate (e.g. allow the stub's 127.0.0.1
   * while still refusing link-local redirect targets).
   * Production construction never sets this.
   */
  isAddressAllowedForTesting?: (ip: string) => boolean
  /** Test seam: shorten the absolute fetch deadline. */
  timeoutMsForTesting?: number
}

interface PinnedFetchOptions {
  lookupFn: HostnameLookupFn
  isAllowed: (ip: string) => boolean
  redirectsLeft: number
  timeoutMs: number
}

/**
 * One guarded fetch: resolve + range-check, connect pinned to a
 * verified IP, follow redirects by re-running the whole guard
 * per hop, cap body size and time.
 */
async function fetchGuardedText(url: URL, options: PinnedFetchOptions): Promise<string> {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const addresses = await resolvePublicAddresses(hostname, options.lookupFn, options.isAllowed)
  const address = addresses[0]
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest

  const { promise, resolve, reject } = Promise.withResolvers<string>()
  // Absolute deadline (K058-R3): a drip-feeding source holds the
  // socket idle-timeout at bay forever, so the whole hop is also
  // bounded wall-clock. Cleared on settle; redirect hops start a
  // fresh deadline for the new request.
  let request: ClientRequest
  const deadline = setTimeout(() => {
    request.destroy(new Error('feed source fetch timed out'))
  }, options.timeoutMs)
  deadline.unref?.()
  const settleResolve = (value: string) => {
    clearTimeout(deadline)
    resolve(value)
  }
  const settleReject = (error: Error) => {
    clearTimeout(deadline)
    reject(error)
  }
  {
    const requestOptions: Record<string, unknown> = {
      host: address,
      port,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        'host': url.host,
        'accept':
          'application/rss+xml, application/atom+xml, application/xml, text/html;q=0.9, text/plain;q=0.8',
        'accept-encoding': 'identity',
        'user-agent': 'AgentoFeed/1.0',
      },
    }
    if (url.protocol === 'https:' && !isIP(hostname)) {
      // Certificate/SNI identity stays the original hostname
      // while the socket goes to the verified address.
      requestOptions.servername = hostname
    }
    request = transport(requestOptions, (response) => {
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        if (options.redirectsLeft <= 0) {
          settleReject(new Error('feed source redirect limit reached'))
          return
        }
        let next: URL
        try {
          next = new URL(response.headers.location, url)
        } catch {
          settleReject(new Error('feed source redirect location is invalid'))
          return
        }
        if (!parseSourceUrl(next.toString())) {
          settleReject(new Error('feed source redirect is not a public http(s) URL'))
          return
        }
        clearTimeout(deadline)
        resolve(fetchGuardedText(next, { ...options, redirectsLeft: options.redirectsLeft - 1 }))
        return
      }
      if (status < 200 || status >= 300) {
        response.resume()
        settleReject(new Error(`feed source answered HTTP ${status}`))
        return
      }
      const contentType = String(response.headers['content-type'] ?? '').toLowerCase()
      if (contentType && !/(xml|html|text|json|rss|atom)/.test(contentType)) {
        response.resume()
        settleReject(new Error('feed source content type is not feed/html text'))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > FEED_FETCH_MAX_BYTES) {
          request.destroy(new Error('feed source response too large'))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => settleResolve(Buffer.concat(chunks).toString('utf8')))
      response.on('error', settleReject)
    })
    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new Error('feed source fetch timed out'))
    })
    request.on('error', settleReject)
    request.end()
  }
  return promise
}

function decodeEntities(text: string): string {
  // Numeric refs outside the Unicode range (K058-R2: &#x110000;)
  // decode to nothing instead of throwing RangeError mid-parse.
  const fromCodePoint = (code: number): string =>
    Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function stripTags(html: string): string {
  // Unwrap CDATA first (else the tag stripper eats it as a tag),
  // strip real markup, decode entities, then strip once more for
  // entity-encoded markup inside descriptions.
  const unwrapped = html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  const stripped = unwrapped
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(stripped)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function capText(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max).trimEnd() : trimmed
}

function tagInner(block: string, names: string[]): string | null {
  for (const name of names) {
    const pattern = new RegExp(
      `<${name.replace(':', '\\:')}[\\s>][\\s\\S]*?<\\/${name.replace(':', '\\:')}>`,
      'i'
    )
    const match = block.match(pattern)
    if (match) {
      const openEnd = match[0].indexOf('>')
      const closeStart = match[0].lastIndexOf('</')
      return match[0].slice(openEnd + 1, closeStart)
    }
    const selfClosing = block.match(new RegExp(`<${name.replace(':', '\\:')}[^>]*\\/>`, 'i'))
    if (selfClosing) {
      return ''
    }
  }
  return null
}

function attrValue(tag: string, attr: string): string | null {
  const match =
    tag.match(new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, 'i')) ??
    tag.match(new RegExp(`${attr}\\s*=\\s*'([^']*)'`, 'i'))
  return match ? decodeEntities(match[1]) : null
}

function resolveAgainst(raw: string, base: string): string | null {
  try {
    return new URL(raw.trim(), base).toString()
  } catch {
    return null
  }
}

function parsePublished(raw: string | null): DateTime | null {
  if (!raw) {
    return null
  }
  const text = decodeEntities(raw).trim()
  const rfc = DateTime.fromRFC2822(text)
  if (rfc.isValid) {
    return rfc
  }
  const iso = DateTime.fromISO(text)
  return iso.isValid ? iso : null
}

function imageFromBlock(block: string, base: string): string | null {
  const media = block.match(/<(?:media:content|media:thumbnail|itunes:image|enclosure)[^>]*>/i)
  if (media) {
    const url = attrValue(media[0], 'url') ?? attrValue(media[0], 'href')
    const type = attrValue(media[0], 'type')
    if (url && (!type || type.startsWith('image/'))) {
      const resolved = resolveAgainst(url, base)
      if (resolved) {
        return resolved
      }
    }
  }
  const enclosureImg = block.match(/<link[^>]*(?:rel\s*=\s*"enclosure")[^>]*>/i)
  if (enclosureImg) {
    const href = attrValue(enclosureImg[0], 'href')
    const type = attrValue(enclosureImg[0], 'type')
    if (href && type?.startsWith('image/')) {
      const resolved = resolveAgainst(href, base)
      if (resolved) {
        return resolved
      }
    }
  }
  return null
}

function parseFeedEntries(
  text: string,
  baseUrl: string,
  sourceName: string,
  isAtom: boolean
): FeedCandidate[] {
  const blockPattern = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi
  const blocks = text.match(blockPattern) ?? []
  const candidates: FeedCandidate[] = []
  for (const block of blocks.slice(0, FEED_MAX_ITEMS_PER_SOURCE)) {
    let linkRaw: string | null = null
    if (isAtom) {
      const linkTags = block.match(/<link[^>]*>/gi) ?? []
      let fallback: string | null = null
      for (const tag of linkTags) {
        const href = attrValue(tag, 'href')
        if (!href) {
          continue
        }
        const rel = attrValue(tag, 'rel')
        if (!rel || rel === 'alternate') {
          linkRaw = href
          break
        }
        fallback ??= href
      }
      linkRaw ??= fallback
    } else {
      const linkInner = tagInner(block, ['link'])
      linkRaw = linkInner ? decodeEntities(linkInner).trim() : null
      if (!linkRaw) {
        const guid = tagInner(block, ['guid'])
        const guidText = guid ? decodeEntities(guid).trim() : null
        if (guidText && /^https?:\/\//i.test(guidText)) {
          linkRaw = guidText
        }
      }
    }
    if (!linkRaw) {
      continue
    }
    const resolvedLink = resolveAgainst(linkRaw, baseUrl)
    const cleanedLink = resolvedLink ? cleanFeedUrl(resolvedLink) : null
    if (!cleanedLink) {
      continue
    }
    const titleRaw = tagInner(block, ['title'])
    const title = capText(stripTags(titleRaw ?? ''), FEED_TITLE_MAX_CHARS)
    if (!title) {
      continue
    }
    const summaryRaw =
      tagInner(block, ['content:encoded', 'description', 'summary', 'encoded']) ?? ''
    const summary = capText(stripTags(summaryRaw), FEED_SUMMARY_MAX_CHARS)
    const published = parsePublished(
      tagInner(block, ['pubDate', 'published', 'updated', 'dc:date'])
    )
    const imageRaw = imageFromBlock(block, baseUrl)
    candidates.push({
      title,
      summary,
      sourceName,
      sourceUrl: cleanedLink,
      imageUrl: imageRaw ? cleanFeedUrl(imageRaw) : null,
      publishedAt: published,
    })
  }
  return candidates
}

function pageExcerpt(text: string, baseUrl: string, sourceName: string): FeedCandidate[] {
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const hostname = parseSourceUrl(baseUrl)?.hostname ?? baseUrl
  const title = capText(stripTags(titleMatch?.[1] ?? ''), FEED_TITLE_MAX_CHARS) || hostname
  const bodyMatch = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
  let body = bodyMatch?.[1] ?? text
  body = body
    .replace(
      /<(script|style|noscript|svg|head|nav|header|footer|aside|form)[\s>][\s\S]*?<\/\1>/gi,
      ' '
    )
    .replace(/<(script|style|noscript|svg|head|nav|header|footer|aside|form)[^>]*\/?>/gi, ' ')
  const summary = capText(stripTags(body), FEED_SUMMARY_MAX_CHARS)
  let imageUrl: string | null = null
  const ogImage = text.match(/<meta[^>]*(?:property|name)\s*=\s*"[^"]*og:image[^"]*"[^>]*>/i)
  if (ogImage) {
    const content = attrValue(ogImage[0], 'content')
    if (content) {
      const resolved = resolveAgainst(content, baseUrl)
      imageUrl = resolved ? cleanFeedUrl(resolved) : null
    }
  }
  const cleaned = cleanFeedUrl(baseUrl)
  if (!cleaned) {
    return []
  }
  return [
    {
      title,
      summary,
      sourceName,
      sourceUrl: cleaned,
      imageUrl,
      publishedAt: null,
    },
  ]
}

/**
 * Parses one fetched document (RSS/Atom/RDF feed or HTML page)
 * into bounded candidates. Exported for specs; the source class
 * is the only production caller.
 */
export function parseFeedDocument(
  text: string,
  baseUrl: string,
  label?: string | null
): FeedCandidate[] {
  const bounded = text.slice(0, FEED_FETCH_MAX_BYTES)
  const hostname = parseSourceUrl(baseUrl)?.hostname ?? baseUrl
  const isAtom = /<feed[\s>]/i.test(bounded)
  const isRss = /<(rss|rdf:RDF|channel)[\s>]/i.test(bounded)
  if (isAtom || isRss) {
    // Source name: user label, else the feed/channel title, else host.
    let channelTitle: string | null = null
    const headEnd = bounded.search(/<item[\s>]|<entry[\s>]/i)
    const headText = headEnd >= 0 ? bounded.slice(0, headEnd) : bounded.slice(0, 4096)
    const titleInner = tagInner(headText, ['title'])
    if (titleInner) {
      channelTitle = capText(stripTags(titleInner), 120) || null
    }
    const sourceName = label?.trim() ? label.trim() : (channelTitle ?? hostname)
    return parseFeedEntries(bounded, baseUrl, sourceName, isAtom)
  }
  return pageExcerpt(bounded, baseUrl, label?.trim() ? label.trim() : hostname)
}

/**
 * The built-in feed source (K058-Q1 = C): RSS/Atom parsing plus
 * a bounded HTML strip for plain pages, behind the SSRF guard.
 */
export class UserUrlFeedSource extends FeedSource {
  readonly name = 'user-url'

  private readonly lookupFn: HostnameLookupFn
  private readonly isAllowed: (ip: string) => boolean
  private readonly timeoutMs: number

  constructor(options: UserUrlFeedSourceOptions = {}) {
    super()
    this.lookupFn = options.lookupFn ?? defaultHostnameLookup
    this.isAllowed = options.isAddressAllowedForTesting ?? isPublicAddress
    this.timeoutMs = options.timeoutMsForTesting ?? FEED_FETCH_TIMEOUT_MS
  }

  async fetch(sources: FeedSourceConfig[], since: DateTime | null): Promise<FeedCandidate[]> {
    const candidates: FeedCandidate[] = []
    for (const source of sources) {
      const url = parseSourceUrl(source.url)
      if (!url) {
        continue
      }
      try {
        const text = await fetchGuardedText(url, {
          lookupFn: this.lookupFn,
          isAllowed: this.isAllowed,
          redirectsLeft: FEED_FETCH_MAX_REDIRECTS,
          timeoutMs: this.timeoutMs,
        })
        const parsed = parseFeedDocument(text, url.toString(), source.label)
        for (const candidate of parsed) {
          if (
            since &&
            candidate.publishedAt &&
            candidate.publishedAt.toMillis() < since.toMillis()
          ) {
            continue
          }
          candidates.push(candidate)
        }
      } catch (error) {
        logger.use('app').warn(
          {
            sourceHost: url.hostname,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Feed source fetch failed; skipping this source'
        )
      }
    }
    return candidates
  }
}
