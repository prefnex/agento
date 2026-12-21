/**
 * The unified inbound shape every channel adapter normalizes to (CH-01,
 * T500): the assistant side never knows which channel a message came from.
 * A new channel is a new adapter producing this shape (CH-04).
 */
export type InboundMessageKind = 'text' | 'voice' | 'file' | 'callback' | 'reaction'

export interface InboundReplyRef {
  externalMessageId: string
  quote: string | null
}

export type InboundReactionItem = { emoji: string } | { customEmojiId: string }

/**
 * A file reference carried by a `file` (or `voice`) message. Only the
 * identifiers Telegram needs to fetch the file later are kept; the file
 * itself is not downloaded at ingest time.
 */
export interface UnifiedFileRef {
  fileId: string
  fileUniqueId?: string
  fileName?: string
  mimeType?: string
  fileSize?: number
}

export interface UnifiedInboundMessage {
  channel: string
  externalUserId: string
  externalChatId: string
  /**
   * The channel's id for the originating message. For `callback` messages
   * this is the id of the message the button was attached to, when present;
   * the callback query's own id is carried in `callbackId` instead.
   */
  externalMessageId: string | null
  kind: InboundMessageKind
  text?: string
  caption?: string
  fileRef?: UnifiedFileRef
  callbackData?: string
  /** The callback query id (callbacks only); the dedupe key for callbacks. */
  callbackId?: string
  /** The channel's reply reference when the user replied to a message (K083, CH-06). */
  replyTo?: InboundReplyRef
  /** Full new reaction set for `kind: 'reaction'` updates (K084, CH-06). */
  reactions?: InboundReactionItem[]
  /** Dedupe key for non-message updates such as reactions (`update_id`, CH-11). */
  updateId?: string
  senderDisplayName?: string
}

/**
 * One inline button on an outbound message (CH-02). Exactly one action
 * applies: `callbackData` (the payload sent back when pressed) or `url`
 * (the website fallback of CH-03 as a button). Labels are producer
 * content — localized by the producer (T103), never by the transport.
 */
export interface OutboundButton {
  label: string
  callbackData?: string
  url?: string
}

/**
 * The unified outbound shape every channel adapter renders (CH-02):
 * the assistant side produces these and never knows which channel a
 * message lands on. A feature the channel cannot render degrades to
 * `linkFallback` — a website link to the same thing (CH-03).
 */
export interface OutboundMessage {
  kind: 'text' | 'edit' | 'typing' | 'delete'
  externalChatId: string
  text?: string
  /** The sent message to edit/delete, for `edit` and `delete` kinds. */
  externalMessageId?: string
  /** External id of the message being replied to. */
  replyToExternalId?: string
  buttons?: readonly OutboundButton[]
  linkFallback?: string
}

/**
 * One channel adapter (CH-04): turns raw channel updates into
 * {@link UnifiedInboundMessage}s and hands them to the ingest service.
 * This abstract class is the container token: providers bind it to the
 * channel's implementation (ARC-21).
 */
export abstract class ChannelAdapter {
  /** Normalizes and forwards one raw channel update. Resolves when handling is done. */
  abstract handleUpdate(update: unknown): Promise<void>
  /** Long-polling receive loop (CH-22); resolves when polling stops. */
  abstract startPolling(): Promise<void>
  /** Stops the long-polling loop, if running. */
  abstract stopPolling(): Promise<void>
}
