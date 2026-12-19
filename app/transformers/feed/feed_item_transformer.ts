import { BaseTransformer } from '@adonisjs/core/transformers'
import type FeedItem from '#models/feed_item'

/** Plain feed item for the `/feed` page (screens §3.15 item card). */
export interface FeedItemResource {
  id: string
  title: string
  summary: string
  sourceName: string
  sourceUrl: string
  imageUrl: string | null
  publishedAt: string | null
  fetchedAt: string | null
  discussed: boolean
  discussedConversationId: string | null
}

export type FeedItemData = FeedItemResource

/** Builds the page resource from an item row (summary only, §7.1). */
export function toFeedItemResource(item: FeedItem): FeedItemResource {
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    sourceName: item.sourceName,
    sourceUrl: item.sourceUrl,
    imageUrl: item.imageUrl,
    publishedAt: item.publishedAt?.toISO() ?? null,
    fetchedAt: item.fetchedAt?.toISO() ?? null,
    discussed: Boolean(item.discussedConversationId),
    discussedConversationId: item.discussedConversationId ?? null,
  }
}

/** One item card of the `/feed` page. */
export default class FeedItemTransformer extends BaseTransformer<FeedItemResource> {
  toObject(): FeedItemData {
    return { ...this.resource }
  }
}
