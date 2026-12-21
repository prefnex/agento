import { useState } from 'react'
import AppIcon, { type AppIconKind } from '~/components/landing/app_brand_icons'
import ChoicePills from '~/components/landing/choice_pills'
import DemoBubble from '~/components/landing/demo_bubble'
import SectionHeading from '~/components/landing/section_heading'
import ServicePreview, { type ServiceId } from '~/components/landing/service_preview'
import { Badge } from '~/components/ui/badge'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/** Six columns, five rows; `true` marks an icon away from the middle (out of focus). */
const ICON_WALL: [AppIconKind, boolean][] = [
  ['site', true],
  ['drive', true],
  ['calendar', true],
  ['gmail', true],
  ['tasks', true],
  ['vault', true],
  ['notion', true],
  ['gmail', false],
  ['site', false],
  ['calendar', false],
  ['drive', false],
  ['telegram', true],
  ['reminders', true],
  ['telegram', false],
  ['memory', false],
  ['notion', false],
  ['vault', false],
  ['approve', true],
  ['site', true],
  ['tasks', false],
  ['log', false],
  ['approve', false],
  ['reminders', false],
  ['calendar', true],
  ['telegram', true],
  ['vault', true],
  ['site', true],
  ['tasks', true],
  ['log', true],
  ['gmail', true],
]

export default function ServicesSection() {
  const { t } = useTranslation()
  const [active, setActive] = useState<ServiceId>('gmail')

  const services = [
    {
      id: 'gmail',
      name: t('home.services.gmail.name'),
      ask: t('home.services.gmail.ask'),
      alone: t('home.services.gmail.alone'),
      first: t('home.services.gmail.first'),
    },
    {
      id: 'calendar',
      name: t('home.services.calendar.name'),
      ask: t('home.services.calendar.ask'),
      alone: t('home.services.calendar.alone'),
      first: t('home.services.calendar.first'),
    },
    {
      id: 'drive',
      name: t('home.services.drive.name'),
      ask: t('home.services.drive.ask'),
      alone: t('home.services.drive.alone'),
      first: t('home.services.drive.first'),
    },
    {
      id: 'notion',
      name: t('home.services.notion.name'),
      ask: t('home.services.notion.ask'),
      alone: t('home.services.notion.alone'),
      first: t('home.services.notion.first'),
    },
  ] as const
  const current = services.find((service) => service.id === active) ?? services[0]

  return (
    <section id="services" className="scroll-mt-24">
      <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-2 lg:gap-14">
        <div>
          <SectionHeading title={t('home.services.title')}>
            {t('home.services.description')}
          </SectionHeading>
          <p className="mt-5 flex max-w-xl items-baseline gap-3 text-lg leading-relaxed text-muted-foreground">
            <Badge>{t('home.services.later')}</Badge>
            <span>{t('home.services.laterText')}</span>
          </p>
        </div>
        <div
          role="img"
          aria-label={t('home.services.iconsLabel')}
          className="grid grid-cols-6 gap-3.5 sm:gap-6"
        >
          {ICON_WALL.map(([kind, far], index) => (
            <AppIcon
              key={index}
              kind={kind}
              className={cn('w-full', far ? 'landing-icon-far' : 'landing-icon')}
            />
          ))}
        </div>
      </div>

      <h3 className="mt-12 mb-4.5 text-xl font-semibold lg:mt-20">{t('home.services.pick')}</h3>
      <ChoicePills
        label={t('home.services.pickLabel')}
        value={active}
        onChange={(value) => {
          const next = services.find((service) => service.id === value)
          if (next) setActive(next.id)
        }}
        options={services.map((service) => ({
          value: service.id,
          label: service.name,
          icon: <AppIcon kind={service.id} className="size-7" />,
        }))}
      />

      <Card
        variant="solid"
        className="mt-5 grid grid-cols-1 gap-0 rounded-2xl p-0 text-base lg:grid-cols-2"
      >
        <div
          aria-live="polite"
          className="flex flex-col justify-center gap-5 p-5 sm:p-10 lg:gap-6 lg:text-lg"
        >
          <DemoBubble from="user" className="self-start">
            {current.ask}
          </DemoBubble>
          <div>
            <h4 className="text-base font-semibold">{t('home.rules.aloneTitle')}</h4>
            <p className="pt-1">{current.alone}</p>
          </div>
          <div>
            <h4 className="text-base font-semibold text-brand">{t('home.services.firstTitle')}</h4>
            <p className="pt-1">{current.first}</p>
          </div>
        </div>
        <div className="flex flex-col justify-center bg-brand/10 px-3.5 py-5 sm:p-11 lg:min-h-115">
          <ServicePreview service={active} />
        </div>
      </Card>
    </section>
  )
}
