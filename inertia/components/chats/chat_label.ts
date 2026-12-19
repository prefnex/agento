export interface ChatLabelSource {
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
}

/**
 * Display label for a conversation (K042): main and side fall back to
 * localized kind labels; channel chats use the linked identity's
 * display name, falling back to the raw channel name for
 * unlinked-since identities (history is kept, the identity is gone).
 */
export function chatLabel(chat: ChatLabelSource, t: (key: string) => string): string {
  if (chat.kind === 'main') {
    return t('conversations.chats.main')
  }
  if (chat.kind === 'channel') {
    return chat.channelDisplayName ?? chat.channel ?? t('conversations.chats.channel')
  }
  return chat.title ?? t('conversations.chats.sideUntitled')
}
