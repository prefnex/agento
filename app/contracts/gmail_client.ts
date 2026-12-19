/**
 * Gmail API transport contract (K063, CN-01/T501): the connector's
 * service/tool layer speaks only this plain-data surface; the
 * official-SDK implementation lives under
 * `app/integrations/connectors/gmail/` and is bound by the
 * connections provider (ARC-21). Auth is per-connection: callers
 * pass the K062-resolved access token (refresh-on-use + 401 force
 * refresh live in `ConnectionService`, never here). Implementations
 * return TRIMMED shapes only (CN-07): headers, snippet and a bounded
 * text body — never raw payloads, never attachment bytes.
 */
export interface GmailMessageSummary {
  id: string
  threadId: string | null
  subject: string | null
  from: string | null
  to: string | null
  date: string | null
  snippet: string | null
  labelIds: string[]
}

export interface GmailAttachmentInfo {
  filename: string
  mimeType: string
  size: number | null
}

export interface GmailMessageDetail extends GmailMessageSummary {
  /** Decoded text/plain body (bounded by the implementation). */
  bodyText: string | null
  attachments: GmailAttachmentInfo[]
}

export interface GmailClientAuth {
  accessToken: string
}

export interface GmailSendInput {
  to: string
  subject: string
  body: string
  threadId?: string | null
}

export abstract class GmailClient {
  abstract listMessages(input: {
    auth: GmailClientAuth
    query: string
    maxResults: number
    labelIds?: string[]
  }): Promise<GmailMessageSummary[]>

  abstract getMessage(input: { auth: GmailClientAuth; id: string }): Promise<GmailMessageDetail>

  abstract createDraft(input: {
    auth: GmailClientAuth
    to: string
    subject: string
    body: string
  }): Promise<{ draftId: string; messageId: string | null }>

  abstract modifyMessage(input: {
    auth: GmailClientAuth
    id: string
    addLabelIds?: string[]
    removeLabelIds?: string[]
  }): Promise<{ id: string }>

  abstract sendMessage(input: {
    auth: GmailClientAuth
    message: GmailSendInput
  }): Promise<{ id: string; threadId: string | null }>

  abstract trashMessage(input: { auth: GmailClientAuth; id: string }): Promise<{ id: string }>
}
