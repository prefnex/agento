import { TIME } from '~/components/chats/approval/approval_details'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'

interface Timed {
  title: string | null
  start: string
  end: string
}

const HOUR = 3_600_000
/** Past this the bars are too thin to read. */
const MOST_HOURS = 12
const MOST_OVERLAPS = 3

/** The event over the ones already at its time, on one line of hours (APR-07). */
export default function EventTimes({ event, overlaps }: { event: Timed; overlaps: Timed[] }) {
  const { t, locale } = useTranslation()
  const lanes = [event, ...overlaps.slice(0, MOST_OVERLAPS)]
  const from = Math.floor(Math.min(...lanes.map(({ start }) => Date.parse(start))) / HOUR) * HOUR
  const to = Math.ceil(Math.max(...lanes.map(({ end }) => Date.parse(end))) / HOUR) * HOUR
  if (!(to > from) || to - from > MOST_HOURS * HOUR) {
    return null
  }
  const share = (time: number) => `${((time - from) / (to - from)) * 100}%`

  return (
    <div aria-hidden="true" className="border-border border-t px-4 py-3">
      {lanes.map((lane, index) => {
        const start = Date.parse(lane.start)
        return (
          <div key={`${lane.start}-${index}`} className="relative h-8">
            <span
              style={{
                insetInlineStart: share(start),
                width: share(from + Date.parse(lane.end) - start),
              }}
              className={cn(
                'absolute inset-y-0.5 truncate rounded-sm px-2.5 text-xs leading-7 font-medium',
                index === 0 ? 'bg-brand text-primary-foreground' : 'bg-warning-soft text-warning'
              )}
            >
              {lane.title ?? t('conversations.chats.approval.untitled')}
            </span>
          </div>
        )
      })}
      <div className="border-border text-muted-foreground mt-1 flex justify-between border-t pt-1 text-xs tabular-nums">
        <span>{formatDate(from, locale, TIME)}</span>
        <span>{formatDate(to, locale, TIME)}</span>
      </div>
    </div>
  )
}
