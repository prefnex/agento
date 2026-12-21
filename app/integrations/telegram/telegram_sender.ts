import { GrammyError, HttpError, InlineKeyboard, InputFile, type Bot, type Context } from 'grammy'
import type { OutboundButton } from '#contracts/channel_adapter'
import {
  ChannelSender,
  PermanentChannelError,
  TransientChannelError,
  type EditTextOptions,
  type SendTextOptions,
  type SendTextResult,
} from '#contracts/channel_sender'

/**
 * Classifies a grammY failure for the job layer (QL-30): `429` flood
 * control is transient with `retry_after` carried as milliseconds, `5xx`
 * and network failures (`HttpError`, fetch errors) are transient, and
 * client errors (`400` chat not found, `403` bot blocked…) are
 * permanent — retrying the identical send cannot fix them. Unknown
 * errors are treated as transient: attempts are bounded by the job
 * layer, so a misclassification dead-letters after the last attempt
 * instead of losing the send on the first failure. Only the numeric
 * code survives classification — never the error payload, which holds
 * the message text (SCR-05).
 */
export function classifyTelegramError(
  error: unknown
): TransientChannelError | PermanentChannelError {
  if (error instanceof GrammyError) {
    const code = error.error_code
    if (code === 429) {
      const retryAfter = error.parameters?.retry_after
      return new TransientChannelError({
        code,
        retryAfterMs: retryAfter !== undefined ? retryAfter * 1000 : undefined,
      })
    }
    if (code >= 500) {
      return new TransientChannelError({ code })
    }
    return new PermanentChannelError({ code })
  }
  if (error instanceof HttpError) {
    return new TransientChannelError()
  }
  return new TransientChannelError()
}

function buildInlineKeyboard(buttons: readonly OutboundButton[]): InlineKeyboard | undefined {
  if (buttons.length === 0) {
    return undefined
  }
  const keyboard = new InlineKeyboard()
  for (const button of buttons) {
    // Exactly one action per button (enforced upstream by
    // `validateOutboundButtons`); a label-only button is a caller bug,
    // never silently reinterpreted as its own callback data.
    if (button.url !== undefined && button.callbackData !== undefined) {
      throw new PermanentChannelError({ reason: 'invalid_buttons' })
    }
    if (button.url !== undefined) {
      keyboard.url(button.label, button.url)
    } else if (button.callbackData !== undefined) {
      keyboard.text(button.label, button.callbackData)
    } else {
      throw new PermanentChannelError({ reason: 'invalid_buttons' })
    }
  }
  return keyboard
}

/** Re-throws already-classified channel errors untouched; classifies the rest. */
function asChannelError(error: unknown): TransientChannelError | PermanentChannelError {
  if (error instanceof TransientChannelError || error instanceof PermanentChannelError) {
    return error
  }
  return classifyTelegramError(error)
}

/**
 * Standard emoji allowed in Telegram Bot API `ReactionTypeEmoji`.
 * Source: https://core.telegram.org/bots/api#reactiontypeemoji
 */
export const TELEGRAM_ALLOWED_REACTIONS: readonly string[] = [
  '👍',
  '👎',
  '❤',
  '❤️',
  '🔥',
  '🥰',
  '👏',
  '😁',
  '🤔',
  '🤯',
  '😱',
  '🤬',
  '😢',
  '🎉',
  '🤩',
  '🤮',
  '💩',
  '🙏',
  '👌',
  '🕊',
  '🤡',
  '🥱',
  '🥴',
  '😍',
  '🐳',
  '❤‍🔥',
  '🌚',
  '🌭',
  '💯',
  '🤣',
  '⚡',
  '🍌',
  '🏆',
  '💔',
  '🤨',
  '😐',
  '🍓',
  '🍾',
  '💋',
  '🖕',
  '😈',
  '😴',
  '😭',
  '🤓',
  '👻',
  '👨‍💻',
  '👀',
  '🎃',
  '🙈',
  '😇',
  '😨',
  '🤝',
  '✍',
  '🤗',
  '🫡',
  '🎅',
  '🎄',
  '☃',
  '💅',
  '🤪',
  '🗿',
  '🆒',
  '💘',
  '🙉',
  '🦄',
  '😘',
  '💊',
  '🙊',
  '😎',
  '👾',
  '🤷‍♂️',
  '🤷',
  '🤷‍♀️',
  '😡',
]

/**
 * grammY-backed Telegram sender (CH-15..17, CH-20): `sendMessage` with
 * an inline keyboard built from the unified buttons, `sendChatAction`
 * for the typing indicator (QL-41), `editMessageText` for streaming
 * edits (QL-45) and `deleteMessage`. Shares the `Bot` instance the
 * inbound adapter polls/webhooks with (TelegramProvider) through a
 * resolver, so a token saved in the dashboard takes effect without a
 * restart (K060); with no bot token configured every send is a
 * permanent `not_configured` failure — there is nothing to retry. The
 * bot token is never logged (SCR-05).
 */
export default class TelegramSender extends ChannelSender {
  constructor(private botSource: Bot<Context> | null | (() => Promise<Bot<Context> | null>)) {
    super()
  }

  async sendText(
    externalChatId: string,
    text: string,
    options: SendTextOptions = {}
  ): Promise<SendTextResult> {
    const api = await this.requireApi()
    try {
      const message = await api.sendMessage(externalChatId, text, {
        reply_markup: buildInlineKeyboard(options.buttons ?? []),
        reply_to_message_id: options.replyToExternalId
          ? Number(options.replyToExternalId)
          : undefined,
      })
      return { externalMessageId: String(message.message_id) }
    } catch (error) {
      throw asChannelError(error)
    }
  }

  async editText(
    externalChatId: string,
    externalMessageId: string,
    text: string,
    options: EditTextOptions = {}
  ): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.editMessageText(externalChatId, Number(externalMessageId), text, {
        reply_markup: buildInlineKeyboard(options.buttons ?? []),
      })
    } catch (error) {
      throw asChannelError(error)
    }
  }

  /**
   * Document send (K051 R7): the decrypted vault stream rides a
   * grammY `InputFile` straight into the Bot API upload — the whole
   * file is never buffered in memory here.
   */
  async sendDocument(
    externalChatId: string,
    document: AsyncIterable<Uint8Array>,
    options: { filename?: string; caption?: string } = {}
  ): Promise<{ externalMessageId: string }> {
    const api = await this.requireApi()
    try {
      const message = await api.sendDocument(
        externalChatId,
        new InputFile(document, options.filename),
        options.caption ? { caption: options.caption } : undefined
      )
      return { externalMessageId: String(message.message_id) }
    } catch (error) {
      throw asChannelError(error)
    }
  }

  async sendDraft(externalChatId: string, draftId: number, text: string): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.sendMessageDraft(Number(externalChatId), draftId, text)
    } catch (error) {
      throw asChannelError(error)
    }
  }

  async sendTyping(externalChatId: string): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.sendChatAction(externalChatId, 'typing')
    } catch (error) {
      throw asChannelError(error)
    }
  }

  async setReaction(
    externalChatId: string,
    externalMessageId: string,
    emoji: string | null
  ): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.setMessageReaction(
        externalChatId,
        Number(externalMessageId),
        emoji
          ? [
              {
                type: 'emoji',
                emoji: emoji as Parameters<typeof api.setMessageReaction>[2] extends Array<infer R>
                  ? R extends { type: 'emoji'; emoji: infer E }
                    ? E
                    : never
                  : never,
              },
            ]
          : []
      )
    } catch (error) {
      throw asChannelError(error)
    }
  }

  allowedReactions(): readonly string[] {
    return TELEGRAM_ALLOWED_REACTIONS
  }

  async deleteMessage(externalChatId: string, externalMessageId: string): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.deleteMessage(externalChatId, Number(externalMessageId))
    } catch (error) {
      throw asChannelError(error)
    }
  }

  async answerCallbackQuery(callbackId: string, text?: string): Promise<void> {
    const api = await this.requireApi()
    try {
      await api.answerCallbackQuery(callbackId, text ? { text } : undefined)
    } catch (error) {
      throw asChannelError(error)
    }
  }

  private async requireApi() {
    const bot = typeof this.botSource === 'function' ? await this.botSource() : this.botSource
    if (!bot) {
      throw new PermanentChannelError({ reason: 'not_configured' })
    }
    return bot.api
  }
}
