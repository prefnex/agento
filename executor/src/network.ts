import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Network allowlist enforcement (EX-14). The executor is standalone
 * (EX-10) and imports no core code, so the private-range predicate is
 * a deliberate local copy of the K058 SSRF ranges in
 * `core/app/contracts/feed_source.ts` (`isPrivateAddress`) — keep the
 * two in sync. Sharing the module would couple the executor image to
 * core app code, which EX-10 forbids.
 *
 * An allowlist entry is a hostname or an IP literal. IP literals must
 * be public directly; hostnames must resolve (through the injected
 * lookup) exclusively to public addresses. Anything else — private,
 * loopback, link-local, reserved, unresolvable, malformed, or a URL —
 * refuses the request before execution. Fail closed, always.
 */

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
      inRange('0.0.0.0', 8) ||
      inRange('10.0.0.0', 8) ||
      inRange('100.64.0.0', 10) ||
      inRange('127.0.0.0', 8) ||
      inRange('169.254.0.0', 16) ||
      inRange('172.16.0.0', 12) ||
      inRange('192.0.0.0', 24) ||
      inRange('192.0.2.0', 24) ||
      inRange('192.88.99.0', 24) ||
      inRange('192.168.0.0', 16) ||
      inRange('198.18.0.0', 15) ||
      inRange('198.51.100.0', 24) ||
      inRange('203.0.113.0', 24) ||
      inRange('224.0.0.0', 4) ||
      inRange('240.0.0.0', 4)
    )
  }
  if (family === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') {
      return true
    }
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
      return true
    }
    if ((firstGroup & 0xfe00) === 0xfc00) {
      return true
    }
    if ((firstGroup & 0xff00) === 0xff00) {
      return true
    }
    if (lower.startsWith('2001:db8:') || lower === '2001:db8::') {
      return true
    }
    if (lower.startsWith('64:ff9b:') || lower.startsWith('100::')) {
      return true
    }
    const mapped = lower.match(/(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped && (lower.startsWith('::ffff:') || lower.startsWith('::'))) {
      return isPrivateAddress(mapped[1])
    }
    return false
  }
  return true
}

export type HostnameLookupFn = (hostname: string) => Promise<string[]>

export const defaultHostnameLookup: HostnameLookupFn = async (hostname) => {
  const rows = await lookup(hostname, { all: true, verbatim: true })
  return rows.map((row) => row.address)
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp']

/**
 * Validates a request's network allowlist (EX-14). Resolves to the
 * error code `network_not_allowed` when any entry is malformed or
 * targets an internal/private/reserved address (directly or via
 * DNS), and `null` when the whole list is safe to proceed with.
 * An empty list is always allowed (the container then runs with no
 * network at all).
 */
export async function validateNetworkAllowlist(
  allowlist: readonly string[],
  lookupFn: HostnameLookupFn = defaultHostnameLookup
): Promise<'network_not_allowed' | null> {
  for (const rawEntry of allowlist) {
    const entry = rawEntry.trim().toLowerCase()
    if (!entry || entry.includes('://') || entry.includes('/') || entry.includes('@')) {
      return 'network_not_allowed'
    }
    const host = entry.replace(/^\[|\]$/g, '')
    if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return 'network_not_allowed'
    }
    if (isIP(host)) {
      if (isPrivateAddress(host)) {
        return 'network_not_allowed'
      }
      continue
    }
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) {
      return 'network_not_allowed'
    }
    let addresses: string[]
    try {
      addresses = await lookupFn(host)
    } catch {
      return 'network_not_allowed'
    }
    if (addresses.length === 0 || addresses.some((ip) => isPrivateAddress(ip))) {
      return 'network_not_allowed'
    }
  }
  return null
}
