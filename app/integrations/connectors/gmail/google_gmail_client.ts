import { google } from 'googleapis'
import type { gmail_v1 } from 'googleapis'
import {
  GmailClient,
  GmailHeaderInjectionError,
  type GmailAttachmentInfo,
  type GmailClientAuth,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GmailSendInput,
} from '#contracts/gmail_client'

/** Bounded body excerpt returned to the model (CN-07, K063-R6 cap). */
const BODY_EXCERPT_CHARS = 3000
/** MIME walk bounds (K063-R6): never materialize an unbounded tree. */
const MAX_PART_DEPTH = 10
const MAX_PARTS = 50

function headersOf(message: gmail_v1.Schema$Message): Map<string, string> {
  const headers = new Map<string, string>()
  for (const header of message.payload?.headers ?? []) {
    if (header.name && header.value) {
      headers.set(header.name.toLowerCase(), header.value)
    }
  }
  return headers
}

function summaryOf(message: gmail_v1.Schema$Message): GmailMessageSummary {
  const headers = headersOf(message)
  return {
    id: message.id ?? '',
    threadId: message.threadId ?? null,
    subject: headers.get('subject') ?? null,
    from: headers.get('from') ?? null,
    to: headers.get('to') ?? null,
    date: headers.get('date') ?? null,
    snippet: message.snippet ?? null,
    labelIds: message.labelIds ?? [],
  }
}

function charsetOf(part: gmail_v1.Schema$MessagePart): string {
  for (const header of part.headers ?? []) {
    if (header.name?.toLowerCase() === 'content-type' && header.value) {
      const match = /charset="?([^";\s]+)"?/i.exec(header.value)
      if (match) {
        return match[1]
      }
    }
  }
  return 'utf-8'
}

/** Decodes one MIME part body with its declared charset (K063-R5). */
function decodePart(part: gmail_v1.Schema$MessagePart): string {
  const data = part.body?.data ?? ''
  const bytes = Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  try {
    return new TextDecoder(charsetOf(part)).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** Strips markup + decodes entities for the HTML-only fallback (R5). */
function htmlToText(html: string): string {
  const withoutBlocks = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  const text = withoutBlocks
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
  return text.replace(/\s+/g, ' ').trim()
}

interface WalkState {
  textChunks: string[]
  textLength: number
  htmlText: string | null
  attachments: GmailAttachmentInfo[]
  visited: number
}

/**
 * Bounded MIME walk (K063-R6): depth ≤ 10, ≤ 50 parts, and text
 * collection stops the moment the excerpt cap is reached — the
 * body is truncated DURING the walk, never materialized whole.
 * First text/html part is kept (bounded) as the R5 fallback.
 */
function collectParts(part: gmail_v1.Schema$MessagePart, state: WalkState, depth: number): void {
  if (depth > MAX_PART_DEPTH || state.visited >= MAX_PARTS) {
    return
  }
  if (state.textLength >= BODY_EXCERPT_CHARS) {
    return
  }
  state.visited++

  if (part.filename) {
    state.attachments.push({
      filename: part.filename,
      mimeType: part.mimeType ?? 'application/octet-stream',
      size: part.body?.size ?? null,
    })
  } else if (part.mimeType === 'text/plain' && part.body?.data) {
    const remaining = BODY_EXCERPT_CHARS - state.textLength
    const chunk = decodePart(part).slice(0, remaining)
    state.textChunks.push(chunk)
    state.textLength += chunk.length
  } else if (part.mimeType === 'text/html' && part.body?.data && state.htmlText === null) {
    state.htmlText = htmlToText(decodePart(part)).slice(0, BODY_EXCERPT_CHARS)
  }

  for (const child of part.parts ?? []) {
    collectParts(child, state, depth + 1)
    if (state.visited >= MAX_PARTS || state.textLength >= BODY_EXCERPT_CHARS) {
      return
    }
  }
}

/**
 * RFC 2047 subject encoding (K063-R9b): non-ASCII subjects become
 * folded encoded-words of ≤75 chars each (≤45 UTF-8 bytes per word),
 * joined with CRLF + space. ASCII passes through untouched.
 */
export function encodeSubject(subject: string): string {
  if (/^[\x20-\x7e]*$/.test(subject)) {
    return subject
  }
  const words: string[] = []
  let chunk = ''
  let chunkBytes = 0
  for (const char of subject) {
    const bytes = Buffer.byteLength(char, 'utf8')
    if (chunkBytes + bytes > 45 && chunk) {
      words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
      chunk = ''
      chunkBytes = 0
    }
    chunk += char
    chunkBytes += bytes
  }
  if (chunk) {
    words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
  }
  return words.join('\r\n ')
}

/**
 * Builds the RFC 2822 `raw` payload for draft/send (base64url).
 * Header-bound fields are CR/LF-validated (K063-R1 defense in
 * depth on top of the Vine validators): a dirty `to`/`subject`
 * throws `GmailHeaderInjectionError` before anything is sent.
 */
export function buildRaw(message: GmailSendInput): string {
  if (/[\r\n]/.test(message.to)) {
    throw new GmailHeaderInjectionError('to')
  }
  if (/[\r\n]/.test(message.subject)) {
    throw new GmailHeaderInjectionError('subject')
  }
  const headers = [
    `To: ${message.to}`,
    `Subject: ${encodeSubject(message.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
  ]
  const raw = `${headers.join('\r\n')}\r\n\r\n${message.body}`
  return Buffer.from(raw, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function defaultClientFactory(auth: GmailClientAuth): gmail_v1.Gmail {
  const oauth2 = new google.auth.OAuth2()
  oauth2.setCredentials({ access_token: auth.accessToken })
  return google.gmail({ version: 'v1', auth: oauth2 })
}

/**
 * The googleapis-backed Gmail client (K063, CN-01): per-connection
 * auth is the K062-resolved access token handed in by the caller;
 * token refresh/rotation stays in `ConnectionService` (401s surface
 * to the tool layer, which force-refreshes once through K062). All
 * reads return trimmed shapes (CN-07) — bodies bounded during the
 * MIME walk here, attachments listed by name/size only. The SDK
 * factory is injectable so unit tests stub the transport surface
 * with no network (K063-R3).
 */
export default class GoogleGmailClient extends GmailClient {
  constructor(
    private makeClient: (auth: GmailClientAuth) => gmail_v1.Gmail = defaultClientFactory
  ) {
    super()
  }

  private client(auth: GmailClientAuth): gmail_v1.Gmail {
    return this.makeClient(auth)
  }

  async listMessages(input: {
    auth: GmailClientAuth
    query: string
    maxResults: number
    labelIds?: string[]
  }): Promise<GmailMessageSummary[]> {
    const gmail = this.client(input.auth)
    const listed = await gmail.users.messages.list({
      userId: 'me',
      q: input.query || undefined,
      maxResults: input.maxResults,
      labelIds: input.labelIds,
    })
    const ids = (listed.data.messages ?? []).map((message) => message.id ?? '').filter(Boolean)
    const summaries: GmailMessageSummary[] = []
    for (const id of ids) {
      const fetched = await gmail.users.messages.get({
        userId: 'me',
        id,
        format: 'metadata',
        metadataHeaders: ['Subject', 'From', 'To', 'Date'],
      })
      summaries.push(summaryOf(fetched.data))
    }
    return summaries
  }

  async getMessage(input: { auth: GmailClientAuth; id: string }): Promise<GmailMessageDetail> {
    const gmail = this.client(input.auth)
    const fetched = await gmail.users.messages.get({
      userId: 'me',
      id: input.id,
      format: 'full',
    })
    const message = fetched.data
    const state: WalkState = {
      textChunks: [],
      textLength: 0,
      htmlText: null,
      attachments: [],
      visited: 0,
    }
    if (message.payload) {
      collectParts(message.payload, state, 0)
    }
    const text = state.textChunks.join('\n').trim()
    return {
      ...summaryOf(message),
      bodyText: text ? text : state.htmlText,
      attachments: state.attachments,
    }
  }

  async createDraft(input: {
    auth: GmailClientAuth
    to: string
    subject: string
    body: string
  }): Promise<{ draftId: string; messageId: string | null }> {
    const gmail = this.client(input.auth)
    const created = await gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw: buildRaw(input) } },
    })
    return {
      draftId: created.data.id ?? '',
      messageId: created.data.message?.id ?? null,
    }
  }

  async modifyMessage(input: {
    auth: GmailClientAuth
    id: string
    addLabelIds?: string[]
    removeLabelIds?: string[]
  }): Promise<{ id: string }> {
    const gmail = this.client(input.auth)
    const modified = await gmail.users.messages.modify({
      userId: 'me',
      id: input.id,
      requestBody: { addLabelIds: input.addLabelIds, removeLabelIds: input.removeLabelIds },
    })
    return { id: modified.data.id ?? input.id }
  }

  async sendMessage(input: {
    auth: GmailClientAuth
    message: GmailSendInput
  }): Promise<{ id: string; threadId: string | null }> {
    const gmail = this.client(input.auth)
    const sent = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: buildRaw(input.message), threadId: input.message.threadId ?? undefined },
    })
    return { id: sent.data.id ?? '', threadId: sent.data.threadId ?? null }
  }

  async trashMessage(input: { auth: GmailClientAuth; id: string }): Promise<{ id: string }> {
    const gmail = this.client(input.auth)
    const trashed = await gmail.users.messages.trash({ userId: 'me', id: input.id })
    return { id: trashed.data.id ?? input.id }
  }
}
