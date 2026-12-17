import {
  Brain,
  FolderLock,
  Layers,
  MessageSquare,
  Plug,
  ScrollText,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Badge } from '~/components/ui/badge'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'

export default function FeatureGrid() {
  const { t } = useTranslation()

  const steps = [
    { key: 'step1', number: '01', icon: MessageSquare },
    { key: 'step2', number: '02', icon: Sparkles },
    { key: 'step3', number: '03', icon: ShieldCheck },
  ] as const

  const capabilities = [
    { key: 'approvals', icon: ShieldCheck, badgeVariant: 'brand' as const },
    { key: 'memory', icon: Brain, badgeVariant: 'neutral' as const },
    { key: 'vault', icon: FolderLock, badgeVariant: 'neutral' as const },
    { key: 'connectors', icon: Plug, badgeVariant: 'neutral' as const },
    { key: 'spaces', icon: Layers, badgeVariant: 'neutral' as const },
    { key: 'activity', icon: ScrollText, badgeVariant: 'success' as const },
  ] as const

  return (
    <>
      <section id="how-it-works" className="flex flex-col gap-6 scroll-mt-24">
        <div className="flex max-w-2xl flex-col gap-2">
          <Badge variant="brand" className="w-fit">
            {t('home.steps.eyebrow')}
          </Badge>
          <h2 className="text-3xl font-semibold tracking-tight">{t('home.steps.title')}</h2>
          <p className="text-base text-muted-foreground">{t('home.steps.subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {steps.map(({ key, number, icon: Icon }) => (
            <Card key={key} className="gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
                  <Icon className="size-5" aria-hidden="true" />
                </div>
                <span className="font-mono text-sm font-semibold tabular-nums text-muted-foreground">
                  {number}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-semibold">{t(`home.steps.items.${key}.title`)}</h3>
                <p className="text-sm text-muted-foreground">
                  {t(`home.steps.items.${key}.description`)}
                </p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section id="capabilities" className="flex flex-col gap-6 scroll-mt-24">
        <div className="flex max-w-2xl flex-col gap-2">
          <Badge variant="neutral" className="w-fit">
            {t('home.capabilities.eyebrow')}
          </Badge>
          <h2 className="text-3xl font-semibold tracking-tight">{t('home.capabilities.title')}</h2>
          <p className="text-base text-muted-foreground">{t('home.capabilities.subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {capabilities.map(({ key, icon: Icon, badgeVariant }) => (
            <Card key={key} className="gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
                  <Icon className="size-5" aria-hidden="true" />
                </div>
                <Badge variant={badgeVariant}>{t(`home.capabilities.items.${key}.tag`)}</Badge>
              </div>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-semibold">
                  {t(`home.capabilities.items.${key}.title`)}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {t(`home.capabilities.items.${key}.description`)}
                </p>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </>
  )
}
