import AppIcon from '~/components/landing/app_brand_icons'
import DemoBubble from '~/components/landing/demo_bubble'
import SectionHeading from '~/components/landing/section_heading'
import { Badge } from '~/components/ui/badge'
import { useTranslation } from '~/hooks/use_translation'

export default function ChannelsSection() {
  const { t } = useTranslation()

  const channels = [
    { id: 'site', name: t('home.channels.site.name'), text: t('home.channels.site.text') },
    {
      id: 'telegram',
      name: t('home.channels.telegram.name'),
      text: t('home.channels.telegram.text'),
    },
  ] as const

  return (
    <section
      id="channels"
      className="grid scroll-mt-24 grid-cols-1 items-center gap-8 lg:grid-cols-2 lg:gap-16"
    >
      <div>
        <SectionHeading title={t('home.channels.title')}>
          {t('home.channels.description')}
        </SectionHeading>
        <ul className="pt-7">
          {channels.map((channel) => (
            <li key={channel.id} className="flex items-center gap-4 border-t border-border py-3.5">
              <AppIcon kind={channel.id} className="size-12 shrink-0" />
              <div className="min-w-0 flex-1">
                <b className="text-lg font-semibold">{channel.name}</b>
                <p className="text-muted-foreground">{channel.text}</p>
              </div>
              <Badge variant="success">{t('home.channels.available')}</Badge>
            </li>
          ))}
        </ul>
      </div>

      <div className="landing-devices">
        <div className="ms-7 overflow-hidden rounded-xl bg-card shadow-elevation-2 sm:ms-18">
          <div className="flex gap-1.5 border-b border-border px-4 py-3" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-input" />
            <span className="size-2.5 rounded-full bg-input" />
            <span className="size-2.5 rounded-full bg-input" />
          </div>
          <div className="flex min-h-60 sm:min-h-82">
            <div
              className="flex w-15 shrink-0 flex-col items-center gap-3 border-e border-border py-4"
              aria-hidden="true"
            >
              <span className="size-8 rounded-md bg-brand" />
              <span className="size-8 rounded-md bg-muted" />
              <span className="size-8 rounded-md bg-muted" />
              <span className="size-8 rounded-md bg-muted" />
            </div>
            <div className="flex flex-1 flex-col gap-2.5 p-4 sm:p-5">
              <b className="font-semibold">{t('home.channels.site.name')}</b>
              <DemoBubble from="user">{t('home.channels.site.ask')}</DemoBubble>
              <DemoBubble from="assistant">{t('home.channels.site.reply')}</DemoBubble>
            </div>
          </div>
        </div>
        <div className="landing-phone flex flex-col gap-3 rounded-2xl border-4 border-muted bg-card px-3.5 py-4 shadow-elevation-3">
          <div className="flex items-center gap-2 border-b border-border pb-3">
            <AppIcon kind="telegram" className="size-6" />
            <b className="font-semibold">{t('home.channels.telegram.name')}</b>
          </div>
          <DemoBubble from="user">{t('home.channels.telegram.ask')}</DemoBubble>
          <DemoBubble from="assistant">{t('home.channels.telegram.reply')}</DemoBubble>
        </div>
      </div>
    </section>
  )
}
