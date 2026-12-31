import { urlFor } from '~/client'
import { postJson } from '~/lib/post_json'

export interface VoiceTicket {
  ticket: string
  /** The WebSocket the ticket opens. */
  address: string
}

/** Asks for a voice conversation (T308 LVC-03). The desktop app replaces this module. */
export async function openVoiceTicket(conversationId: string): Promise<VoiceTicket> {
  const { ticket } = await postJson<{ ticket: string }>(
    urlFor('chats.voice.store', { id: conversationId })
  )
  return { ticket, address: `${window.location.origin.replace(/^http/, 'ws')}/voice/live` }
}
