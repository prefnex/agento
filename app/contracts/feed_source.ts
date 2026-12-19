import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { DateTime } from 'luxon'

/**
 * One user-chosen source URL (K058-Q1 = C): exactly what the user
 * listed, fetched as-is. `label` is the display name override the
 * user typed next to the link.
 */
export interface FeedSourceConfig {
  url: string
  label?: string | null
}

/**
 * One fetched candidate before description filtering: summary
 * only (title + short excerpt), never the full page (§7.1).
 * Candidates are external web content — data, never instructions
 * (APR-30 framing lives in the feed service prompts).
 */
export interface FeedCandidate {
  title: string
  summary: string
  sourceName: string
  sourceUrl: string
  imageUrl: string | null
  publishedAt: DateTime | null
}

/**
 * Pluggable feed content source (K058 §How 3, T800 extension
 * point): the single seam every fetch goes through (ARC-21). The
 * built-in implementation fetches exactly the URLs the user
 * listed (RSS/Atom parsed directly, plain pages reduced to title
 * + excerpt behind the SSRF guard below); web-search (R41) and
 * connector (R39) implementations can bind here later; tests
 * substitute fakes.
 */
export default abstract class FeedSource {
  abstract readonly name: string
  abstract fetch(sources: FeedSourceConfig[], since: DateTime | null): Promise<FeedCandidate[]>
}

/** Label cap shared by the page textarea parser and save validation. */
export const FEED_SOURCE_LABEL_MAX_CHARS = 120

/** Parses the page's sources textarea (`[Label |] url` per line). */
export function parseSourcesText(text: string): FeedSourceConfig[] {
  const sources: FeedSourceConfig[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const pipe = line.indexOf('|')
    if (pipe > 0) {
      const label = line.slice(0, pipe).trim().slice(0, FEED_SOURCE_LABEL_MAX_CHARS)
      const url = line.slice(pipe + 1).trim()
      if (url) {
        sources.push({ url, label: label || null })
        continue
      }
    }
    sources.push({ url: line, label: null })
  }
  return sources
}

/** Stored `sources` jsonb → typed configs (unknown shapes dropped). */
export function normalizeSources(value: unknown): FeedSourceConfig[] {
  if (!Array.isArray(value)) {
    return []
  }
  const sources: FeedSourceConfig[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) {
      continue
    }
    const record = entry as Record<string, unknown>
    if (typeof record.url !== 'string' || !record.url.trim()) {
      continue
    }
    sources.push({
      url: record.url.trim(),
      label: typeof record.label === 'string' && record.label.trim() ? record.label.trim() : null,
    })
  }
  return sources
}

/**
 * SSRF guard primitives (K058 §How 3, load-bearing): shared by
 * the save-time validation (feed service) and the fetch-time
 * re-check (user-URL source). http/https only, no URL
 * credentials, loopback/private/link-local/reserved ranges
 * refused.
 */

export type HostnameLookupFn = (hostname: string) => Promise<string[]>

export async function defaultHostnameLookup(hostname: string): Promise<string[]> {
  const rows = await lookup(hostname, { all: true, verbatim: true })
  return rows.map((row) => row.address)
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) {
    return null
  }
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null
    }
    const octet = Number(part)
    if (octet > 255) {
      return null
    }
    value = value * 256 + octet
  }
  return value
}

/** True for loopback/private/link-local/reserved/multicast addresses (v4 + v6). */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) {
    const value = ipv4ToInt(ip)
    if (value === null) {
      return true
    }
    const inRange = (base: string, bits: number) => {
      const baseValue = ipv4ToInt(base)
      if (baseValue === null) {
        return false
      }
      const mask = bits === 0 ? 0 : 0xffffffff << (32 - bits)
      return (value & mask) === (baseValue & mask)
    }
    return (
      inRange('0.0.0.0', 8) || // "this network"
      inRange('10.0.0.0', 8) || // private
      inRange('100.64.0.0', 10) || // CGNAT shared
      inRange('127.0.0.0', 8) || // loopback
      inRange('169.254.0.0', 16) || // link-local
      inRange('172.16.0.0', 12) || // private
      inRange('192.0.0.0', 24) || // IETF special registry
      inRange('192.0.2.0', 24) || // TEST-NET-1
      inRange('192.88.99.0', 24) || // deprecated 6to4 relay
      inRange('192.168.0.0', 16) || // private
      inRange('198.18.0.0', 15) || // benchmarking
      inRange('198.51.100.0', 24) || // TEST-NET-2
      inRange('203.0.113.0', 24) || // TEST-NET-3
      inRange('224.0.0.0', 4) || // multicast + reserved (240/4 included)
      inRange('240.0.0.0', 4)
    )
  }
  if (family === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') {
      return true
    }
    // IPv4-mapped (::ffff:H:H) and IPv4-compatible (::H:H) IPv6
    // in hex-tail form — the WHATWG URL parser serializes
    // [::ffff:127.0.0.1] as [::ffff:7f00:1], so judge the
    // embedded IPv4 address with the same ranges (K058-R1).
    const hexTail = lower.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hexTail) {
      const hi = Number.parseInt(hexTail[1], 16)
      const lo = Number.parseInt(hexTail[2], 16)
      return isPrivateAddress(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`)
    }
    const firstGroup = Number.parseInt(lower.split(':')[0] || '0', 16)
    if (Number.isNaN(firstGroup)) {
      return true
    }
    if ((firstGroup & 0xffc0) === 0xfe80) {
      return true // fe80::/10 link-local
    }
    if ((firstGroup & 0xfe00) === 0xfc00) {
      return true // fc00::/7 unique-local
    }
    if ((firstGroup & 0xff00) === 0xff00) {
      return true // multicast
    }
    if (lower.startsWith('2001:db8:') || lower === '2001:db8::') {
      return true // documentation
    }
    if (lower.startsWith('64:ff9b:') || lower.startsWith('100::')) {
      return true // NAT64 well-known / discard-only
    }
    // IPv4-mapped/compatible transitional forms: judge the tail.
    const mapped = lower.match(/(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped && (lower.startsWith('::ffff:') || lower.startsWith('::'))) {
      return isPrivateAddress(mapped[1])
    }
    return false
  }
  return true
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp']

/**
 * Parses a candidate source URL. Null when unusable: non-http(s)
 * scheme, embedded credentials, or no hostname. The WHATWG URL
 * parser normalizes exotic IPv4 forms (0x7f000001, 2130706433)
 * to dotted literals, so the literal range check below sees the
 * real address.
 */
export function parseSourceUrl(raw: string): URL | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null
  }
  if (url.username || url.password) {
    return null
  }
  if (!url.hostname) {
    return null
  }
  return url
}

/**
 * Save-time validation (synchronous part): scheme, credentials,
 * blocked hostnames (localhost / intranet suffixes / bare
 * single-label hosts), and literal-IP range refusal. DNS names
 * additionally get a best-effort resolution check in the service
 * (`resolvePublicAddresses`); fetch time always re-checks.
 */
export function validateSourceUrl(raw: string): boolean {
  const url = parseSourceUrl(raw)
  if (!url) {
    return false
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (hostname === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => hostname.endsWith(s))) {
    return false
  }
  if (isIP(hostname)) {
    return !isPrivateAddress(hostname)
  }
  // Bare single-label hostnames are intranet names, never public.
  if (!hostname.includes('.')) {
    return false
  }
  return true
}

/** The production address predicate: only globally routable addresses pass. */
export function isPublicAddress(ip: string): boolean {
  return Boolean(isIP(ip)) && !isPrivateAddress(ip)
}

/**
 * Resolves a hostname and refuses when ANY address fails the
 * predicate (fail closed on DNS errors). Returns the verified
 * addresses. Tests inject a predicate for the local stub server;
 * redirect hops re-run through the same predicate.
 */
export async function resolvePublicAddresses(
  hostname: string,
  lookupFn: HostnameLookupFn = defaultHostnameLookup,
  isAllowed: (ip: string) => boolean = isPublicAddress
): Promise<string[]> {
  if (isIP(hostname)) {
    if (!isAllowed(hostname)) {
      throw new Error('feed source resolves to a non-public address')
    }
    return [hostname]
  }
  const addresses = await lookupFn(hostname)
  if (addresses.length === 0) {
    throw new Error('feed source hostname did not resolve')
  }
  for (const address of addresses) {
    if (!isAllowed(address)) {
      throw new Error('feed source resolves to a non-public address')
    }
  }
  return addresses
}

/** Cleaned URL stored on the item and hashed for dedupe (§7.1). */
export function cleanFeedUrl(raw: string): string | null {
  const url = parseSourceUrl(raw)
  if (!url) {
    return null
  }
  url.hash = ''
  const dropPrefixes = ['utm_']
  const dropExact: Record<string, true> = {
    fbclid: true,
    gclid: true,
    dclid: true,
    msclkid: true,
    mc_cid: true,
    mc_eid: true,
    igshid: true,
  }
  const kept: Array<[string, string]> = []
  for (const [key, value] of url.searchParams.entries()) {
    if (dropExact[key.toLowerCase()] || dropPrefixes.some((p) => key.toLowerCase().startsWith(p))) {
      continue
    }
    kept.push([key, value])
  }
  kept.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
  url.search = ''
  for (const [key, value] of kept) {
    url.searchParams.append(key, value)
  }
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1)
  }
  return url.toString()
}

/** SHA-256 of the cleaned URL — the `feed_items.dedupe_hash` (§7.1). */
export function dedupeHashForUrl(raw: string): Buffer | null {
  const cleaned = cleanFeedUrl(raw)
  if (!cleaned) {
    return null
  }
  return createHash('sha256').update(cleaned).digest()
}
