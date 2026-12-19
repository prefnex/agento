import { google } from 'googleapis'
import type { gmail_v1 } from 'googleapis'
import {
  GmailClient,
  type GmailAttachmentInfo,
  type GmailClientAuth,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GmailSendInput,
} from '#contracts/gmail_client'

/** Bounded body excerpt returned to the model (CN-07). */
const BODY_EXCERPT_CHARS = 3000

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

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

function collectParts(
  part: gmail_v1.Schema$MessagePart,
  textParts: string[],
  attachments: GmailAttachmentInfo[]
): void {
  if (part.filename) {
    attachments.push({
      filename: part.filename,
      mimeType: part.mimeType ?? 'application/octet-stream',
      size: part.body?.size ?? null,
    })
  } else if (part.mimeType === 'text/plain' && part.body?.data) {
    textParts.push(decodeBase64Url(part.body.data))
  }
  for (const child of part.parts ?? []) {
    collectParts(child, textParts, attachments)
  }
}

function encodeSubject(subject: string): string {
  // RFC 2047 encoded-word for non-ASCII subjects; ASCII passes through.
  return /^[\x20-\x7e]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`
}

/** Builds the RFC 2822 `raw` payload for draft/send (base64url). */
function buildRaw(message: GmailSendInput): string {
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

/**
 * The googleapis-backed Gmail client (K063, CN-01): per-connection
 * auth is the K062-resolved access token handed in by the caller;
 * token refresh/rotation stays in `ConnectionService` (401s surface
 * to the tool layer, which force-refreshes once through K062). All
 * reads return trimmed shapes (CN-07) — bodies bounded here,
 * attachments listed by name/size only.
 */
export default class GoogleGmailClient extends GmailClient {
  private client(auth: GmailClientAuth): gmail_v1.Gmail {
    const oauth2 = new google.auth.OAuth2()
    oauth2.setCredentials({ access_token: auth.accessToken })
    return google.gmail({ version: 'v1', auth: oauth2 })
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

  async getMessage(input: {
    auth: GmailClientAuth
    id: string
  }): Promise<GmailMessageDetail> {
    const gmail = this.client(input.auth)
    const fetched = await gmail.users.messages.get({
      userId: 'me',
      id: input.id,
      format: 'full',
    })
    const message = fetched.data
    const textParts: string[] = []
    const attachments: GmailAttachmentInfo[] = []
    if (message.payload) {
      collectParts(message.payload, textParts, attachments)
    }
    const body = textParts.join('\n').trim()
    return {
      ...summaryOf(message),
      bodyText: body ? body.slice(0, BODY_EXCERPT_CHARS) : null,
      attachments,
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

  async trashMessage(input: {
    auth: GmailClientAuth
    id: string
  }): Promise<{ id: string }> {
    const gmail = this.client(input.auth)
    const trashed = await gmail.users.messages.trash({ userId: 'me', id: input.id })
    return { id: trashed.data.id ?? input.id }
  }
}
