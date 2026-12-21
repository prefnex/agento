import { useState } from 'react'
import { FileText } from 'lucide-react'
import DemoBubble from '~/components/landing/demo_bubble'
import SectionHeading from '~/components/landing/section_heading'
import { Card } from '~/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'
import { useTranslation } from '~/hooks/use_translation'

export default function AsksSection() {
  const { t } = useTranslation()
  const [active, setActive] = useState('reminders')

  const asks = [
    {
      id: 'reminders',
      title: t('home.asks.reminders.title'),
      line: t('home.asks.reminders.line'),
      ask: t('home.asks.reminders.ask'),
      reply: t('home.asks.reminders.reply'),
    },
    {
      id: 'files',
      title: t('home.asks.files.title'),
      line: t('home.asks.files.line'),
      ask: t('home.asks.files.ask'),
      reply: t('home.asks.files.reply'),
    },
    {
      id: 'followUp',
      title: t('home.asks.followUp.title'),
      line: t('home.asks.followUp.line'),
      ask: t('home.asks.followUp.ask'),
      reply: t('home.asks.followUp.reply'),
    },
    {
      id: 'tasks',
      title: t('home.asks.tasks.title'),
      line: t('home.asks.tasks.line'),
      ask: t('home.asks.tasks.ask'),
      reply: t('home.asks.tasks.reply'),
    },
  ]
  const current = asks.find((item) => item.id === active) ?? asks[0]

  return (
    <section>
      <SectionHeading title={t('home.asks.title')}>{t('home.asks.description')}</SectionHeading>
      <div className="mt-6 grid grid-cols-1 items-center gap-5 lg:mt-12 lg:grid-cols-2 lg:gap-14">
        <ToggleGroup
          aria-label={t('home.asks.label')}
          value={[active]}
          onValueChange={(values) => {
            const next = values[0]
            if (next !== undefined) setActive(next)
          }}
          className="w-full flex-wrap gap-2 bg-transparent p-0 lg:flex-col lg:items-stretch lg:gap-1"
        >
          {asks.map((item) => (
            <ToggleGroupItem
              key={item.id}
              value={item.id}
              className="bg-muted text-base aria-pressed:bg-brand-soft aria-pressed:shadow-none lg:h-auto lg:flex-col lg:items-start lg:gap-0 lg:rounded-xl lg:bg-transparent lg:px-5 lg:py-4 lg:text-start"
            >
              <span className="lg:text-xl lg:font-semibold">{item.title}</span>
              <span className="hidden font-normal text-muted-foreground lg:block">{item.line}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <Card
          variant="solid"
          aria-live="polite"
          className="min-h-60 justify-center gap-4 text-base sm:p-8 lg:min-h-84 lg:text-lg"
        >
          <DemoBubble from="user">{current.ask}</DemoBubble>
          <DemoBubble from="assistant">{current.reply}</DemoBubble>
          {current.id === 'files' ? (
            <div className="flex items-center gap-3 rounded-lg bg-muted p-3.5 text-base">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                <FileText className="size-5" aria-hidden="true" />
              </span>
              <span className="flex flex-col">
                <span className="font-medium">{t('home.asks.files.fileName')}</span>
                <span className="text-sm text-muted-foreground">
                  {t('home.asks.files.fileSource')}
                </span>
              </span>
            </div>
          ) : null}
          {current.id === 'tasks' ? (
            <ul className="divide-y divide-border rounded-lg bg-muted px-4 text-base">
              {[
                { name: t('home.asks.tasks.stepRead'), state: t('home.asks.tasks.stateDone') },
                { name: t('home.asks.tasks.stepWrite'), state: t('home.asks.tasks.stateWorking') },
                { name: t('home.asks.tasks.stepSend'), state: t('home.asks.tasks.stateWaiting') },
              ].map((step) => (
                <li key={step.name} className="flex items-center justify-between gap-3 py-3">
                  <span>{step.name}</span>
                  <span className="text-sm text-muted-foreground">{step.state}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>
    </section>
  )
}
