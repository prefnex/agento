import { BaseTransformer } from '@adonisjs/core/transformers'
import type Feed from '#models/feed'
import type { FeedSourceConfig } from '#contracts/feed_source'
import { normalizeSources } from '#contracts/feed_source'
import { intervalToMinutes } from '#models/monitor'

/** Plain feed row for the `/feed` page (K058): chrome + editor state. */
export interface FeedResource {
  prompt: string
  sources: FeedSourceConfig[]
  status: string
  refreshEveryMinutes: number
  lastRefreshedAt: string | null
  nextRefreshAt: string | null
}

export type FeedData = FeedResource

/** Builds the page resource from the feed row. */
export function toFeedResource(feed: Feed): FeedResource {
  return {
    prompt: feed.prompt,
    sources: normalizeSources(feed.sources),
    status: feed.status,
    refreshEveryMinutes: intervalToMinutes(feed.refreshEvery),
    lastRefreshedAt: feed.lastRefreshedAt?.toISO() ?? null,
    nextRefreshAt: feed.nextRefreshAt?.toISO() ?? null,
  }
}

/** One feed config card of the `/feed` page. */
export default class FeedTransformer extends BaseTransformer<FeedResource> {
  toObject(): FeedData {
    return { ...this.resource }
  }
}
