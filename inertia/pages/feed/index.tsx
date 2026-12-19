import { Head } from '@inertiajs/react'
import { Form, Link } from '@adonisjs/inertia/react'
import { ExternalLink, MessagesSquare, Pause, Play, RefreshCw } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Badge } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Feed = Data.Feed.Feed
type FeedItem = Data.Feed.FeedItem

type PageProps = InertiaProps<{
  feed: Feed | null
  items: FeedItem[]
  cooldownMinutes: number
  minRefreshMinutes: number
}>

const INTERVALS = [
  { minutes: 60, key: 'feed.interval.hourly' },
  { minutes: 360, key: 'feed.interval.6hours' },
  { minutes: 1440, key: 'feed.interval.daily' },
  { minutes: 10080, key: 'feed.interval.weekly' },
] as const

function sourcesText(feed: Feed | null): string {
  if (!feed) {
    return ''
  }
  return feed.sources
    .map((source) => (source.label ? `${source.label} | ${source.url}` : source.url))
    .join('\n')
}

/**
 * Personal feed (K058, screens §3.15): the description card
 * ("الـFeed بتاعك عن:") with the sources editor, manual refresh
 * and pause, then the item cards — title, summary, source + time,
 * thumbnail when present, open-source link, and "ناقش" which
 * opens a side conversation about the item. Item content renders
 * as published (`dir="auto"`).
 */
export default function Feed({ feed, items }: PageProps) {
  const { t, locale } = useTranslation()
  const paused = feed?.status === 'paused'
  const intervalValue = String(
    INTERVALS.some((interval) => interval.minutes === feed?.refreshEveryMinutes)
      ? feed?.refreshEveryMinutes
      : 1440
  )

  return (
    <AppLayout>
      <Head title={t('feed.title')} />
      <PageHeader
        title={t('feed.title')}
        actions={
          feed ? (
            <span className="flex items-center gap-1">
              <Form route="feed.refresh" method="post" options={{ preserveScroll: true }}>
                <Button type="submit" variant="secondary" size="sm">
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                  {t('feed.refreshNow')}
                </Button>
              </Form>
              <Form route="feed.setStatus" method="post" options={{ preserveScroll: true }}>
                <input type="hidden" name="status" value={paused ? 'active' : 'paused'} />
                <Button type="submit" variant="ghost" size="sm">
                  {paused ? (
                    <Play aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Pause aria-hidden="true" className="size-3.5" />
                  )}
                  {paused ? t('feed.resume') : t('feed.pause')}
                </Button>
              </Form>
            </span>
          ) : null
        }
      />

      <Form route="feed.save" method="post" options={{ preserveScroll: true }}>
        {({ processing }) => (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="feed-prompt">{t('feed.subtitle')}</Label>
              <Textarea
                id="feed-prompt"
                name="prompt"
                defaultValue={feed?.prompt ?? ''}
                placeholder={t('feed.promptPlaceholder')}
                rows={3}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="feed-sources">{t('feed.sourcesLabel')}</Label>
              <Textarea
                id="feed-sources"
                name="sourcesText"
                defaultValue={sourcesText(feed)}
                placeholder={t('feed.sourcesPlaceholder')}
                rows={4}
                dir="ltr"
              />
              <p className="text-xs text-muted-foreground">{t('feed.sourcesHint')}</p>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="feed-interval">{t('feed.refreshEveryLabel')}</Label>
                <Select
                  name="refreshEveryMinutes"
                  defaultValue={intervalValue}
                  items={INTERVALS.map((interval) => ({
                    value: String(interval.minutes),
                    label: t(interval.key),
                  }))}
                >
                  <SelectTrigger id="feed-interval" className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INTERVALS.map((interval) => (
                      <SelectItem key={interval.minutes} value={String(interval.minutes)}>
                        {t(interval.key)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={processing}>
                {t('feed.save')}
              </Button>
            </div>
          </div>
        )}
      </Form>

      {paused ? <p className="mt-4 text-sm text-muted-foreground">{t('feed.paused')}</p> : null}

      {items.length > 0 ? (
        <GroupedList className="mt-6">
          {items.map((item) => (
            <GroupedListRow key={item.id} className="items-start">
              {item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt=""
                  loading="lazy"
                  className="mt-0.5 size-16 shrink-0 rounded-lg object-cover"
                />
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <span dir="auto" className="font-medium">
                  {item.title}
                </span>
                {item.summary ? (
                  <p dir="auto" className="line-clamp-3 text-sm text-muted-foreground">
                    {item.summary}
                  </p>
                ) : null}
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span dir="auto">{item.sourceName}</span>
                  <span>
                    {formatDate(item.publishedAt ?? item.fetchedAt ?? '', locale, {
                      dateStyle: 'medium',
                    })}
                  </span>
                  {item.discussed ? (
                    <Badge variant="neutral">{t('feed.discussedBadge')}</Badge>
                  ) : null}
                </span>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                >
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                  {t('feed.openSource')}
                </a>
                {item.discussed && item.discussedConversationId ? (
                  <Link
                    route="chats.show"
                    routeParams={{ id: item.discussedConversationId }}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    <MessagesSquare aria-hidden="true" className="size-3.5" />
                    {t('feed.discuss')}
                  </Link>
                ) : (
                  <Form
                    route="feed.discuss"
                    routeParams={{ id: item.id }}
                    method="post"
                    options={{ preserveScroll: true }}
                  >
                    <Button type="submit" size="sm">
                      <MessagesSquare aria-hidden="true" className="size-3.5" />
                      {t('feed.discuss')}
                    </Button>
                  </Form>
                )}
              </div>
            </GroupedListRow>
          ))}
        </GroupedList>
      ) : (
        <p className="mt-6 text-sm text-muted-foreground">
          {feed && feed.sources.length > 0 ? t('feed.empty') : t('feed.emptyNoSources')}
        </p>
      )}
    </AppLayout>
  )
}
