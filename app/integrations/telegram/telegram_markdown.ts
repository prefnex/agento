const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])
const WORD_CHAR_RE = /[\p{L}\p{N}]/u
const WHITESPACE_RE = /\s/
const FENCE_OPEN_RE = /^[ \t]{0,3}```([^\n`]*)$/
const FENCE_CLOSE_RE = /^[ \t]{0,3}```[ \t]*$/
const HEADING_RE = /^#{1,6}[ \t]+(.+)$/
const UNORDERED_LIST_RE = /^([ \t]*)[-*+][ \t]+(.*)$/

interface InlineContext {
  insideBold?: boolean
  insideItalic?: boolean
  insideLink?: boolean
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && WORD_CHAR_RE.test(char)
}

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && WHITESPACE_RE.test(char)
}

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
 * Validates an already `&<>`-escaped URL extracted from `[text](url)`.
 * Only `http:`, `https:`, and `mailto:` are permitted (MDR-04).
 */
function isSafeEscapedUrl(escapedUrl: string): boolean {
  const trimmed = escapedUrl.trim()
  if (trimmed.length === 0 || /\s/.test(trimmed) || hasControlChar(trimmed)) {
    return false
  }
  if (trimmed.includes('&lt;') || trimmed.includes('&gt;')) {
    return false
  }
  const candidate = trimmed.replace(/&amp;/g, '&')
  let parsed: URL
  try {
    parsed = new URL(candidate)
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

function countRun(text: string, index: number, char: string): number {
  let count = 0
  while (index + count < text.length && text[index + count] === char) {
    count += 1
  }
  return count
}

/** Finds the closing backtick run of exact length `ticks`, or -1 if unclosed. */
function findCodeSpanClose(text: string, start: number, ticks: number): number {
  let pos = start
  while (pos < text.length) {
    if (text[pos] === '`') {
      const run = countRun(text, pos, '`')
      if (run === ticks) {
        return pos
      }
      pos += run
      continue
    }
    pos += 1
  }
  return -1
}

function isValidQuotedTitle(text: string): boolean {
  if (text.length < 2) {
    return false
  }
  const quote = text[0]
  if ((quote !== '"' && quote !== "'") || text[text.length - 1] !== quote) {
    return false
  }
  let trailingBackslashes = 0
  for (let i = text.length - 2; i >= 1 && text[i] === '\\'; i -= 1) {
    trailingBackslashes += 1
  }
  if (trailingBackslashes % 2 === 1) {
    return false
  }
  for (let i = 1; i < text.length - 1; i += 1) {
    if (text[i] === '\\' && i + 1 < text.length - 1) {
      i += 1
      continue
    }
    if (text[i] === quote) {
      return false
    }
  }
  return true
}

/**
 * Extracts the URL from a link destination, accepting an optional quoted
 * Markdown title (`url "title"` or `url 'title'`) and dropping the title.
 */
function extractLinkUrl(rawDestination: string): string | null {
  const trimmed = rawDestination.trim()
  if (trimmed.length === 0) {
    return null
  }
  const wsMatch = /\s/.exec(trimmed)
  if (!wsMatch) {
    return trimmed
  }
  const urlPart = trimmed.slice(0, wsMatch.index)
  const titlePart = trimmed.slice(wsMatch.index).trim()
  if (urlPart.length === 0 || !isValidQuotedTitle(titlePart)) {
    return null
  }
  return urlPart
}

/**
 * Parses `[label](url)` or `[label](url "title")` starting at `start`
 * (where `text[start] === '['`). Returns bracket/paren positions or `null` when incomplete.
 */
function parseLinkBounds(
  text: string,
  start: number
): { closeBracket: number; closeParen: number } | null {
  let pos = start + 1
  let bracketDepth = 1
  while (pos < text.length) {
    if (text[pos] === '`') {
      const ticks = countRun(text, pos, '`')
      const closeCode = findCodeSpanClose(text, pos + ticks, ticks)
      if (closeCode !== -1) {
        pos = closeCode + ticks
        continue
      }
      pos += ticks
      continue
    }
    if (text[pos] === '[') {
      bracketDepth += 1
    } else if (text[pos] === ']') {
      bracketDepth -= 1
      if (bracketDepth === 0) {
        break
      }
    }
    pos += 1
  }

  if (bracketDepth !== 0 || pos === start + 1 || text[pos + 1] !== '(') {
    return null
  }

  const closeBracket = pos
  pos = closeBracket + 2
  let parenDepth = 1
  let activeQuote: '"' | "'" | null = null
  while (pos < text.length) {
    const ch = text[pos]
    if (activeQuote !== null) {
      if (ch === '\\' && pos + 1 < text.length) {
        pos += 2
        continue
      }
      if (ch === activeQuote) {
        activeQuote = null
      }
      pos += 1
      continue
    }
    if ((ch === '"' || ch === "'") && pos > closeBracket + 2 && isWhitespace(text[pos - 1])) {
      activeQuote = ch
      pos += 1
      continue
    }
    if (ch === '(') {
      parenDepth += 1
    } else if (ch === ')') {
      parenDepth -= 1
      if (parenDepth === 0) {
        return { closeBracket, closeParen: pos }
      }
    }
    pos += 1
  }
  return null
}

function findDoubleMarkerClose(text: string, start: number, marker: '**' | '__'): number {
  let pos = start
  while (pos < text.length) {
    if (text[pos] === '`') {
      const ticks = countRun(text, pos, '`')
      const closeCode = findCodeSpanClose(text, pos + ticks, ticks)
      pos = closeCode !== -1 ? closeCode + ticks : pos + ticks
      continue
    }
    if (text.startsWith(marker, pos) && pos > start && !isWhitespace(text[pos - 1])) {
      // For `***both***` or `**hello *world***`, let the inner `*` close before `**`.
      if (marker === '**' && text[pos + 2] === '*') {
        const run = countRun(text, pos, '*')
        if (run >= 3) {
          return pos + run - 2
        }
      }
      if (marker === '__' && isWordChar(text[pos + 2])) {
        pos += 2
        continue
      }
      return pos
    }
    pos += 1
  }
  return -1
}

function findSingleMarkerClose(text: string, start: number, marker: '*' | '_'): number {
  const doubleMarker = marker === '*' ? '**' : '__'
  let pos = start
  while (pos < text.length) {
    if (text[pos] === '`') {
      const ticks = countRun(text, pos, '`')
      const closeCode = findCodeSpanClose(text, pos + ticks, ticks)
      pos = closeCode !== -1 ? closeCode + ticks : pos + ticks
      continue
    }
    if (text.startsWith(doubleMarker, pos)) {
      const innerClose = findDoubleMarkerClose(text, pos + 2, doubleMarker)
      if (innerClose !== -1) {
        pos = innerClose + 2
        continue
      }
      pos += 2
      continue
    }
    if (text[pos] === marker && pos > start && !isWhitespace(text[pos - 1])) {
      if (marker === '_' && isWordChar(text[pos + 1])) {
        pos += 1
        continue
      }
      return pos
    }
    pos += 1
  }
  return -1
}

function convertInline(text: string, ctx: InlineContext = {}): string {
  let out = ''
  let i = 0

  while (i < text.length) {
    const ch = text[i]

    // Inline code spans: markers inside are left untouched (already HTML-escaped).
    if (ch === '`') {
      const ticks = countRun(text, i, '`')
      const closeIdx = findCodeSpanClose(text, i + ticks, ticks)
      if (closeIdx !== -1) {
        let code = text.slice(i + ticks, closeIdx)
        if (
          ticks > 1 &&
          code.length >= 2 &&
          code.startsWith(' ') &&
          code.endsWith(' ') &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1)
        }
        if (code.length > 0) {
          out += `<code>${code}</code>`
          i = closeIdx + ticks
          continue
        }
      }
      out += text.slice(i, i + ticks)
      i += ticks
      continue
    }

    // Links: `[text](url)` and `[text](url "title")` with strict http/https/mailto allowlist.
    if (ch === '[' && !ctx.insideLink) {
      const bounds = parseLinkBounds(text, i)
      if (bounds) {
        const rawLabel = text.slice(i + 1, bounds.closeBracket)
        const rawDestination = text.slice(bounds.closeBracket + 2, bounds.closeParen)
        const extractedUrl = extractLinkUrl(rawDestination)
        if (extractedUrl !== null && isSafeEscapedUrl(extractedUrl)) {
          const href = extractedUrl.replace(/"/g, '&quot;')
          const label = convertInline(rawLabel, { ...ctx, insideLink: true })
          out += `<a href="${href}">${label}</a>`
        } else {
          out += text.slice(i, bounds.closeParen + 1)
        }
        i = bounds.closeParen + 1
        continue
      }
    }

    // Bold: `**...**` and `__...__` (checked before single markers).
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const marker = text.slice(i, i + 2) as '**' | '__'
      const canOpen =
        i + 2 < text.length &&
        !isWhitespace(text[i + 2]) &&
        (marker !== '__' || !isWordChar(text[i - 1]))
      if (canOpen) {
        const closeIdx = findDoubleMarkerClose(text, i + 2, marker)
        if (closeIdx !== -1) {
          const inner = convertInline(text.slice(i + 2, closeIdx), { ...ctx, insideBold: true })
          out += ctx.insideBold ? inner : `<b>${inner}</b>`
          i = closeIdx + 2
          continue
        }
      }
      out += marker
      i += 2
      continue
    }

    // Italic: `*...*` and `_..._`
    if (ch === '*' || ch === '_') {
      const canOpen =
        i + 1 < text.length &&
        !isWhitespace(text[i + 1]) &&
        text[i + 1] !== ch &&
        (ch !== '_' || !isWordChar(text[i - 1]))
      if (canOpen) {
        const closeIdx = findSingleMarkerClose(text, i + 1, ch)
        if (closeIdx !== -1) {
          const inner = convertInline(text.slice(i + 1, closeIdx), { ...ctx, insideItalic: true })
          out += ctx.insideItalic ? inner : `<i>${inner}</i>`
          i = closeIdx + 1
          continue
        }
      }
      out += ch
      i += 1
      continue
    }

    out += ch
    i += 1
  }

  return out
}

/**
 * Pure Markdown → Telegram HTML converter (T107, MDR-04).
 *
 * Escapes `&`, `<`, and `>` first so raw model HTML can never survive as
 * markup, then converts the small Telegram-supported subset: bold, italic,
 * inline code, fenced code blocks (`<pre>`), headings (as bold lines),
 * unordered list bullets (`•`), and allowlisted links (`http`/`https`/`mailto`).
 * Inline conversion runs across whole non-fence segments (supporting multi-line
 * spans), while headings and unordered list items keep line-based structure.
 * Unclosed markers (including half-streamed drafts) stay literal text.
 */
export function markdownToTelegramHtml(markdown: string): string {
  if (markdown.length === 0) {
    return ''
  }

  const escaped = escapeHtml(markdown.replace(/\r\n?/g, '\n'))
  const lines = escaped.split('\n')
  const output: string[] = []
  let segmentLines: string[] = []

  const flushSegment = () => {
    if (segmentLines.length === 0) {
      return
    }
    output.push(convertInline(segmentLines.join('\n')))
    segmentLines = []
  }

  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (FENCE_OPEN_RE.test(line)) {
      let closeIndex = -1
      for (let scan = index + 1; scan < lines.length; scan += 1) {
        if (FENCE_CLOSE_RE.test(lines[scan])) {
          closeIndex = scan
          break
        }
      }
      flushSegment()
      if (closeIndex !== -1) {
        const body = lines.slice(index + 1, closeIndex).join('\n')
        output.push(`<pre>${body}</pre>`)
        index = closeIndex + 1
        continue
      }
      // Unclosed fence (e.g. mid-stream draft): keep the opening fence literal
      // rather than emitting an unclosed `<pre>`.
      output.push(line)
      index += 1
      continue
    }

    const headingMatch = HEADING_RE.exec(line)
    if (headingMatch) {
      const content = headingMatch[1].replace(/[ \t]+#+[ \t]*$/, '').trim()
      if (content.length > 0) {
        flushSegment()
        output.push(`<b>${convertInline(content, { insideBold: true })}</b>`)
        index += 1
        continue
      }
    }

    const listMatch = UNORDERED_LIST_RE.exec(line)
    if (listMatch) {
      flushSegment()
      segmentLines.push(`${listMatch[1]}• ${listMatch[2]}`)
      index += 1
      continue
    }

    segmentLines.push(line)
    index += 1
  }

  flushSegment()
  return output.join('\n')
}
