import type { OutboundButton } from '#contracts/channel_adapter'

export type { OutboundButton }

/** Hard bounds for outbound buttons (Telegram platform limits). */
export const MAX_OUTBOUND_BUTTONS = 8
export const MAX_BUTTON_LABEL_CHARS = 64
export const MAX_CALLBACK_DATA_BYTES = 64

/**
 * Validates outbound buttons against the channel limits, returning a
 * machine-readable reason code or `null` when valid: at most
 * {@link MAX_OUTBOUND_BUTTONS} buttons, labels 1–64 chars, and exactly
 * one action per button — `callbackData` (1–64 **bytes**, Telegram's
 * limit) xor `url`. Shared by the delivery service (typed error to the
 * caller at enqueue) and the outbound job (permanent dead-letter for
 * legacy payloads that bypassed the service).
 */
export function validateOutboundButtons(
  buttons: readonly OutboundButton[] | undefined
): string | null {
  if (buttons === undefined) {
    return null
  }
  if (buttons.length > MAX_OUTBOUND_BUTTONS) {
    return 'too_many_buttons'
  }
  for (const button of buttons) {
    if (button.label.trim().length === 0 || button.label.length > MAX_BUTTON_LABEL_CHARS) {
      return 'invalid_button_label'
    }
    const hasCallback = button.callbackData !== undefined
    const hasUrl = button.url !== undefined
    if (hasCallback && hasUrl) {
      return 'ambiguous_button_action'
    }
    if (!hasCallback && !hasUrl) {
      return 'missing_button_action'
    }
    if (hasCallback) {
      const bytes = Buffer.byteLength(button.callbackData as string, 'utf8')
      if (bytes < 1 || bytes > MAX_CALLBACK_DATA_BYTES) {
        return 'invalid_callback_data'
      }
    }
    if (hasUrl && (button.url as string).trim().length === 0) {
      return 'invalid_button_url'
    }
  }
  return null
}

/**
 * Splits message text into `limit`-bounded chunks on code-point
 * boundaries (never mid-surrogate-pair). Telegram counts UTF-16 code
 * units toward its 4096 limit, so chunk sizes budget by code units
 * (`codePoint.length` is 1 or 2) — a 4096-unit text stays one chunk,
 * 4097 becomes `[4096, 1]`.
 */
export function splitMessageText(text: string, limit = 4096): string[] {
  if (text.length === 0) {
    return []
  }
  const chunks: string[] = []
  let current = ''
  let currentUnits = 0
  for (const codePoint of text) {
    const units = codePoint.length
    if (currentUnits > 0 && currentUnits + units > limit) {
      chunks.push(current)
      current = ''
      currentUnits = 0
    }
    current += codePoint
    currentUnits += units
  }
  if (current.length > 0) {
    chunks.push(current)
  }
  return chunks
}

/**
 * A transient channel delivery failure: the send may succeed on a later
 * attempt. `retryAfterMs` carries the channel's flood-control hint
 * (Telegram `429` `retry_after`, QL-30) so the job layer delays the retry
 * instead of hot-looping; `code` is the numeric channel error code when
 * the channel provided one. Carries no message text and no secrets.
 */
/**
 * Finds `emoji` in a channel's allowed reaction list, ignoring the
 * emoji-presentation selector U+FE0F on both sides (K085): models write
 * "✍️" while lists often hold "✍", and Telegram accepts either. Returns
 * the list's own spelling, or null when the emoji is not allowed.
 */
export function matchAllowedEmoji(allowed: readonly string[], emoji: string): string | null {
  const bare = (value: string) => value.replace(/\uFE0F/g, '').trim()
  const wanted = bare(emoji)
  if (!wanted) {
    return null
  }
  return allowed.find((entry) => bare(entry) === wanted) ?? null
}

/**
 * The allowed list with duplicate spellings removed (❤ and ❤️ are one
 * reaction), for showing it to the model as a closed choice (K085).
 */
export function distinctAllowedEmoji(allowed: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of allowed) {
    const key = entry.replace(/\uFE0F/g, '')
    if (!seen.has(key)) {
      seen.add(key)
      out.push(entry)
    }
  }
  return out
}

export class TransientChannelError extends Error {
  readonly retryAfterMs?: number
  readonly code?: number

  constructor(options: { retryAfterMs?: number; code?: number } = {}) {
    super('Transient channel delivery error')
    this.name = 'TransientChannelError'
    this.retryAfterMs = options.retryAfterMs
    this.code = options.code
  }
}

/**
 * A permanent channel delivery failure: retrying the same send cannot
 * succeed (bot blocked `403`, chat not found `400`, unsupported channel).
 * The job layer dead-letters the send instead of retrying it. `code` is
 * the numeric channel error code when provided; `reason` is a short
 * machine-readable tag, never user content.
 */
export class PermanentChannelError extends Error {
  readonly code?: number
  readonly reason?: string

  constructor(options: { code?: number; reason?: string } = {}) {
    super('Permanent channel delivery error')
    this.name = 'PermanentChannelError'
    this.code = options.code
    this.reason = options.reason
  }
}

export interface SendTextOptions {
  buttons?: readonly OutboundButton[]
  /** External id of the message being replied to, when known. */
  replyToExternalId?: string
}

export interface EditTextOptions {
  buttons?: readonly OutboundButton[]
}

export interface SendTextResult {
  externalMessageId: string
}

/**
 * The outbound half of a channel adapter (CH-02, CH-04): renders one
 * unified outbound message onto its channel. This abstract class is the
 * container token: providers bind it to the channel's implementation
 * (ARC-21), and tests swap in a fake — no test ever talks to a channel.
 *
 * Errors are classified by the implementation into
 * {@link TransientChannelError} (retry later, honoring `retryAfterMs`)
 * and {@link PermanentChannelError} (dead-letter); the job layer maps
 * them onto BullMQ attempts.
 */
export abstract class ChannelSender {
  /** Sends a new text message; resolves with the channel's message id. */
  abstract sendText(
    externalChatId: string,
    text: string,
    options?: SendTextOptions
  ): Promise<SendTextResult>
  /** Replaces the text (and optionally buttons) of a sent message. */
  abstract editText(
    externalChatId: string,
    externalMessageId: string,
    text: string,
    options?: EditTextOptions
  ): Promise<void>
  /**
   * Streams an ephemeral preview draft in place (Telegram Bot API
   * `sendMessageDraft`, CH-17): smooth LLM streaming without repeatedly
   * editing a posted message. Optional so channels without draft
   * support (e.g. WhatsApp) stay unchanged.
   */
  sendDraft?(externalChatId: string, draftId: number, text: string): Promise<void>
  /** Shows the channel's "typing…" indicator in the chat (QL-41). */
  abstract sendTyping(externalChatId: string): Promise<void>
  /**
   * Sends a document from a stream (K051 R7): implementations must
   * stream the bytes to the channel (grammY InputFile over the
   * decrypted stream) — never buffer the whole file. Default:
   * permanent unsupported, so channels/fakes without documents
   * fail closed instead of silently dropping the file.
   */
  async sendDocument(
    _externalChatId: string,
    _document: AsyncIterable<Uint8Array>,
    _options?: { filename?: string; caption?: string }
  ): Promise<SendTextResult> {
    throw new PermanentChannelError({ reason: 'document_unsupported' })
  }
  /**
   * Sets or removes the assistant's reaction on a message (K085, CH-07).
   * Optional so channels without reaction support omit it and the
   * `react_to_message` tool is not offered there (CH-04).
   */
  setReaction?(
    externalChatId: string,
    externalMessageId: string,
    emoji: string | null
  ): Promise<void>
  /** Standard emoji accepted by this channel from bots (K085, OVR-54). */
  allowedReactions(): readonly string[] {
    return []
  }
  /** Deletes a previously sent message, where the channel allows it. */
  abstract deleteMessage(externalChatId: string, externalMessageId: string): Promise<void>
  /**
   * Acknowledges a callback query (K040 approval buttons): stops the
   * client's loading state. Concrete no-op by default so channels
   * without callback queries (and existing fakes) keep compiling;
   * Telegram overrides it with `answerCallbackQuery`.
   */
  async answerCallbackQuery(_callbackId: string, _text?: string): Promise<void> {}
}
