import { BaseTransformer } from '@adonisjs/core/transformers'

/** Plain conversation header produced by the chats read service (K042). */
export interface ChatConversationResource {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
}

export type ChatConversationData = {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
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
    ])
  }
}
