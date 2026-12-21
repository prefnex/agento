import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import AppIcon from '~/components/landing/app_brand_icons'
import { Avatar } from '~/components/ui/avatar'
import { Badge } from '~/components/ui/badge'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export type ServiceId = 'gmail' | 'calendar' | 'drive' | 'notion'

/** A drawn example of what the assistant hands back in each service. */
export default function ServicePreview({ service }: { service: ServiceId }) {
  const Preview = PREVIEWS[service]
  return <Preview />
}

const PREVIEWS: Record<ServiceId, () => ReactNode> = {
  gmail: MailPreview,
  calendar: CalendarPreview,
  drive: DrivePreview,
  notion: NotionPreview,
}

function PreviewWindow({
  service,
  title,
  children,
}: {
  service: ServiceId
  title: string
  children: ReactNode
}) {
  return (
    <Card variant="solid" className="gap-0 text-base shadow-elevation-2">
      <div className="flex items-center gap-2.5 border-b border-border pb-3.5">
        <AppIcon kind={service} className="size-6" />
        <b className="font-semibold">{title}</b>
      </div>
      {children}
    </Card>
  )
}

function MailPreview() {
  const { t } = useTranslation()
  const mails = [
    {
      from: t('home.preview.mail.oneFrom'),
      text: t('home.preview.mail.oneText'),
      tag: t('home.preview.mail.oneTag'),
      variant: 'brand',
      avatar: 'bg-brand-soft text-brand',
    },
    {
      from: t('home.preview.mail.twoFrom'),
      text: t('home.preview.mail.twoText'),
      tag: t('home.preview.mail.twoTag'),
      variant: 'warning',
      avatar: 'bg-warning-soft text-warning',
    },
    {
      from: t('home.preview.mail.threeFrom'),
      text: t('home.preview.mail.threeText'),
      tag: t('home.preview.mail.threeTag'),
      variant: 'neutral',
      avatar: 'bg-success-soft text-success',
    },
  ] as const

  return (
    <PreviewWindow service="gmail" title={t('home.preview.mail.title')}>
      <ul className="divide-y divide-border">
        {mails.map((mail) => (
          <li key={mail.from} className="flex items-center gap-3 py-3">
            <Avatar aria-hidden="true" className={mail.avatar}>
              {mail.from.slice(0, 1)}
            </Avatar>
            <div className="min-w-0 flex-1">
              <b className="font-semibold">{mail.from}</b>
              <p className="text-sm text-muted-foreground">{mail.text}</p>
            </div>
            <Badge variant={mail.variant} className="hidden sm:inline-flex">
              {mail.tag}
            </Badge>
          </li>
        ))}
      </ul>
      <div className="rounded-lg bg-muted px-4 py-3.5">
        <b className="font-semibold">{t('home.preview.mail.draftTitle')}</b>
        <p>{t('home.preview.mail.draft')}</p>
      </div>
    </PreviewWindow>
  )
}

function CalendarPreview() {
  const { t } = useTranslation()
  const hours = [
    { hour: 9 },
    { hour: 10, title: t('home.preview.calendar.call'), tone: 'bg-success-soft' },
    {
      hour: 11,
      title: t('home.preview.calendar.team'),
      note: t('home.preview.calendar.teamNote'),
      tone: 'bg-brand-soft',
    },
    { hour: 12 },
    {
      hour: 1,
      title: t('home.preview.calendar.dentist'),
      note: t('home.preview.calendar.dentistNote'),
      tone: 'ring-2 ring-brand ring-inset',
    },
    { hour: 2 },
  ]

  return (
    <PreviewWindow service="calendar" title={t('home.preview.calendar.title')}>
      <ul className="pt-2">
        {hours.map((slot) => (
          <li key={slot.hour} className="flex gap-3">
            <span className="w-5 shrink-0 text-end text-sm text-muted-foreground tabular-nums">
              {slot.hour}
            </span>
            <div className="mt-2.5 min-h-10 flex-1 border-t border-border py-1">
              {slot.title ? (
                <div
                  className={cn(
                    'flex flex-wrap items-baseline justify-between gap-x-2 rounded-md px-3 py-1.5 font-medium',
                    slot.tone
                  )}
                >
                  {slot.title}
                  {slot.note ? (
                    <span className="text-sm font-normal text-muted-foreground">{slot.note}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </PreviewWindow>
  )
}

function DrivePreview() {
  const { t } = useTranslation()

  return (
    <PreviewWindow service="drive" title={t('home.preview.drive.title')}>
      <div className="grid grid-cols-2 gap-3.5 pt-4.5">
        <div className="rounded-lg bg-brand-soft p-3">
          <div className="grid h-32 grid-cols-3 gap-2 rounded-sm bg-card p-3.5" aria-hidden="true">
            {Array.from({ length: 12 }, (_, cell) => (
              <span
                key={cell}
                className={cn('rounded-xs', cell < 3 ? 'bg-success/45' : 'bg-muted')}
              />
            ))}
          </div>
          <b className="block pt-3 font-semibold">{t('home.preview.drive.sheet')}</b>
          <p className="text-sm text-muted-foreground">{t('home.preview.drive.sheetNote')}</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <div className="flex h-32 flex-col gap-3 rounded-sm bg-card p-3.5" aria-hidden="true">
            <span className="h-2 w-1/2 rounded-xs bg-brand/55" />
            <span className="h-2 rounded-xs bg-muted" />
            <span className="h-2 w-3/5 rounded-xs bg-muted" />
            <span className="h-2 rounded-xs bg-muted" />
            <span className="h-2 w-2/5 rounded-xs bg-muted" />
          </div>
          <b className="block pt-3 font-semibold">{t('home.preview.drive.doc')}</b>
          <p className="text-sm text-muted-foreground">{t('home.preview.drive.docNote')}</p>
        </div>
      </div>
    </PreviewWindow>
  )
}

function NotionPreview() {
  const { t } = useTranslation()
  const items = [
    { text: t('home.preview.notion.one'), done: true },
    { text: t('home.preview.notion.two'), done: false },
    { text: t('home.preview.notion.three'), done: false },
  ]

  return (
    <PreviewWindow service="notion" title={t('home.preview.notion.title')}>
      <div className="px-1 pt-5 pb-1.5">
        <b className="text-2xl font-semibold">{t('home.preview.notion.page')}</b>
        <p className="text-muted-foreground">{t('home.preview.notion.pageNote')}</p>
        <ul className="pt-3.5">
          {items.map((item) => (
            <li key={item.text} className="flex items-center gap-3 py-2">
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-sm border',
                  item.done
                    ? 'border-brand bg-brand text-primary-foreground'
                    : 'border-muted-foreground'
                )}
              >
                {item.done ? <Check className="size-3.5" /> : null}
              </span>
              {item.text}
            </li>
          ))}
        </ul>
      </div>
    </PreviewWindow>
  )
}
