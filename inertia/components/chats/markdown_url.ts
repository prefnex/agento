const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Allowlists `http:`, `https:`, and `mailto:` URLs for rendered Markdown links
 * (T107, MDR-03). Rejects control characters, relative URLs, and disallowed
 * protocols such as `javascript:` or `data:`.
 */
export function isSafeMarkdownUrl(href: string | undefined | null): href is string {
  if (!href) {
    return false
  }
  const trimmed = href.trim()
  if (trimmed.length === 0 || hasControlChar(trimmed)) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return false
  }
  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    parsed.hostname.length === 0
  ) {
    return false
  }
  if (parsed.protocol === 'mailto:' && parsed.pathname.length === 0) {
    return false
  }
  return true
}
