import { BaseTransformer } from '@adonisjs/core/transformers'
import type { ThinkingLevel } from '#contracts/ai_gateway'

/** One containing space of the conversation (K071 chip, SPC-03). */
export interface ChatConversationSpace {
  id: string
  name: string
}

/**
 * Plain conversation header produced by the chats read service
 * (K042); `spaces` carries the containing spaces (K071 chip).
 */
export interface ChatConversationResource {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
  thinkingLevel: ThinkingLevel
  spaces: ChatConversationSpace[]
}

export type ChatConversationData = {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
  thinkingLevel: ThinkingLevel
  spaces: ChatConversationSpace[]
}

/** Header of the `/chats/:id` view (kind drives the read-only notice). */
export default class ChatConversationTransformer extends BaseTransformer<ChatConversationResource> {
  toObject(): ChatConversationData {
    return this.pick(this.resource, [
      'id',
      'kind',
      'title',
      'channel',
      'channelDisplayName',
      'linked',
      'thinkingLevel',
      'spaces',
    ])
  }
}
