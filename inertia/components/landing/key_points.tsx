import { Clock, Lock, ShieldCheck } from 'lucide-react'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'

export default function KeyPoints() {
  const { t } = useTranslation()

  const points = [
    {
      icon: Clock,
      title: t('home.points.background.title'),
      description: t('home.points.background.description'),
    },
    {
      icon: ShieldCheck,
      title: t('home.points.approval.title'),
      description: t('home.points.approval.description'),
    },
    {
      icon: Lock,
      title: t('home.points.ownership.title'),
      description: t('home.points.ownership.description'),
    },
  ] as const

  return (
    <section aria-label={t('home.points.label')}>
      <Card variant="default">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
          {points.map(({ icon: Icon, title, description }) => (
            <div key={title} className="flex flex-col gap-4">
              <div className="flex size-11 items-center justify-center rounded-full bg-brand-soft text-brand">
                <Icon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="text-base text-muted-foreground">{description}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </section>
  )
}
