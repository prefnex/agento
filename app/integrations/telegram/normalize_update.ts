import type { Message, Update, User } from 'grammy/types'
import type { UnifiedFileRef, UnifiedInboundMessage } from '#contracts/channel_adapter'

const CHANNEL = 'telegram'

function senderDisplayName(from: User): string | undefined {
  const name = [from.first_name, from.last_name].filter((part) => part !== undefined).join(' ')
  if (name) {
    return name
  }
  return from.username ? `@${from.username}` : undefined
}

function fileRefFrom(file: {
  file_id: string
  file_unique_id?: string
  file_name?: string
  mime_type?: string
  file_size?: number
}): UnifiedFileRef {
  return {
    fileId: file.file_id,
    ...(file.file_unique_id ? { fileUniqueId: file.file_unique_id } : {}),
    ...(file.file_name ? { fileName: file.file_name } : {}),
    ...(file.mime_type ? { mimeType: file.mime_type } : {}),
    ...(file.file_size !== undefined ? { fileSize: file.file_size } : {}),
  }
}

/**
 * Normalizes one raw Telegram update into the unified inbound shape
 * (CH-01): `message` updates (text, voice, document, photo) and
 * `callback_query` updates. Anything else (edits, channel posts, reactions,
 * stickers, locations…) returns `null` and is dropped by the caller.
 * Pure and network-free; the caller guarantees grammY's `Update` shape
 * (the bot middleware in polling/webhook mode, a boundary guard otherwise).
 */
export function normalizeTelegramUpdate(update: Update): UnifiedInboundMessage | null {
  if (update.message) {
    return normalizeMessage(update.message)
  }
  if (update.callback_query) {
    return normalizeCallbackQuery(update.callback_query)
  }
  return null
}

function normalizeMessage(message: Message): UnifiedInboundMessage | null {
  const from = message.from
  if (!from || !message.chat) {
    return null
  }

  const base = {
    channel: CHANNEL,
    externalUserId: String(from.id),
    externalChatId: String(message.chat.id),
    externalMessageId: String(message.message_id),
    ...(senderDisplayName(from) ? { senderDisplayName: senderDisplayName(from) } : {}),
  }

  if (message.voice) {
    return { ...base, kind: 'voice', fileRef: fileRefFrom(message.voice) }
  }

  if (message.document) {
    return {
      ...base,
      kind: 'file',
      fileRef: fileRefFrom(message.document),
      ...(message.caption ? { caption: message.caption } : {}),
    }
  }

  if (message.photo && message.photo.length > 0) {
    // Telegram sends every size ascending; the last entry is the largest.
    return {
      ...base,
      kind: 'file',
      fileRef: fileRefFrom(message.photo[message.photo.length - 1]),
      ...(message.caption ? { caption: message.caption } : {}),
    }
  }

  if (message.text !== undefined) {
    return { ...base, kind: 'text', text: message.text }
  }

  return null
}

function normalizeCallbackQuery(
  callbackQuery: NonNullable<Update['callback_query']>
): UnifiedInboundMessage | null {
  const origin = callbackQuery.message
  return {
    channel: CHANNEL,
    externalUserId: String(callbackQuery.from.id),
    externalChatId: origin ? String(origin.chat.id) : '',
    externalMessageId: origin ? String(origin.message_id) : null,
    kind: 'callback',
    callbackId: callbackQuery.id,
    ...(callbackQuery.data !== undefined ? { callbackData: callbackQuery.data } : {}),
    ...(senderDisplayName(callbackQuery.from)
      ? { senderDisplayName: senderDisplayName(callbackQuery.from) }
      : {}),
  }
}
