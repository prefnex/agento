/**
 * The server keeps a picture a little after it is sent (P005 ACC-33), so this page
 * shows its own copy, and does not load it again.
 */
export interface SentPicture {
  conversationId: string
  /** The newest message when it was sent: it is the first one of its name after that. */
  afterId: string | null
  fileName: string | null
  pictureUrl: string | null
}

const MOST_KEPT = 20
const kept: SentPicture[] = []

/** From the moment it leaves: the page can start over before the answer is here. */
export function keepPicture(picture: SentPicture): void {
  if (!picture.pictureUrl) return
  kept.push(picture)
  const oldest = kept.length > MOST_KEPT ? kept.shift() : undefined
  if (oldest?.pictureUrl) URL.revokeObjectURL(oldest.pictureUrl)
}

/** It was not sent, and is back in the box. */
export function dropPicture(picture: SentPicture): void {
  const at = kept.indexOf(picture)
  if (at !== -1) kept.splice(at, 1)
}

interface Sent {
  id: string
  role: string
  attachment: { name: string } | null
}

/** The address of each picture that is still here, by the id of its message. */
export function picturesOf(
  conversationId: string | null,
  messages: readonly Sent[]
): Map<string, string> {
  const found = new Map<string, string>()
  for (const picture of kept) {
    if (!picture.pictureUrl || picture.conversationId !== conversationId) continue
    const message = messages
      .slice(messages.findIndex(({ id }) => id === picture.afterId) + 1)
      .find(
        ({ id, role, attachment }) =>
          role === 'user' && attachment?.name === picture.fileName && !found.has(id)
      )
    if (message) found.set(message.id, picture.pictureUrl)
  }
  return found
}
