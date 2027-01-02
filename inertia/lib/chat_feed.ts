/** How many files go out as one message (P005 ACC-51). */
export const MOST_FILES = 10

/** Pictures sent together arrive one after another, never this far apart. */
const TOGETHER_MS = 60_000

interface FeedMessage {
  role: string
  content: string | null
  createdAt: string | null
  card: unknown
  attachment: { isImage: boolean } | null
  replyTo: unknown
  reactions: readonly unknown[]
}

function isNearby(previous: FeedMessage, next: FeedMessage): boolean {
  if (!previous.createdAt || !next.createdAt) return true
  return Date.parse(next.createdAt) - Date.parse(previous.createdAt) < TOGETHER_MS
}

/**
 * The messages as the chat shows them. Pictures that were sent together are messages of
 * their own, the words with the last one: here they are one item. Any other message is
 * an item alone.
 */
export function chatItems<Message extends FeedMessage>(
  messages: readonly Message[],
  hasPicture: (message: Message) => boolean
): Message[][] {
  const items: Message[][] = []
  for (const message of messages) {
    const group = items.at(-1)
    const previous = group?.at(-1)
    const isMore =
      group &&
      previous &&
      group.length < MOST_FILES &&
      message.role === 'user' &&
      previous.role === 'user' &&
      !previous.content &&
      previous.reactions.length === 0 &&
      !message.replyTo &&
      hasPicture(previous) &&
      hasPicture(message) &&
      isNearby(previous, message)
    if (isMore) {
      group.push(message)
    } else {
      items.push([message])
    }
  }
  return items
}
