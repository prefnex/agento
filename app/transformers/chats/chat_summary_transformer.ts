import { BaseTransformer } from '@adonisjs/core/transformers'

/** Plain enriched row produced by the chats read service (K042). */
export interface ChatSummaryResource {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
  lastMessagePreview: string | null
  lastActivityAt: string | null
}

export type ChatSummaryData = {
  id: string
  kind: string
  title: string | null
  channel: string | null
  channelDisplayName: string | null
  linked: boolean
  lastMessagePreview: string | null
  lastActivityAt: string | null
}

/** One row of the `/chats` list: label, channel identity and preview. */
export default class ChatSummaryTransformer extends BaseTransformer<ChatSummaryResource> {
  toObject(): ChatSummaryData {
    return this.pick(this.resource, [
      'id',
      'kind',
      'title',
      'channel',
      'channelDisplayName',
      'linked',
      'lastMessagePreview',
      'lastActivityAt',
    ])
  }
}
