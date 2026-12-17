import { ArrowRight, Code2, KeyRound, Lock } from 'lucide-react'
import { Link } from '@adonisjs/inertia/react'
import { Badge } from '~/components/ui/badge'
import { buttonVariants } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export default function TrustSection() {
  const { t } = useTranslation()

  const pillars = [
    { key: 'ownership', icon: Lock },
    { key: 'secrets', icon: KeyRound },
    { key: 'openSource', icon: Code2 },
  ] as const

  return (
    <>
      <section id="privacy" className="flex flex-col gap-6 scroll-mt-24">
        <div className="flex max-w-2xl flex-col gap-2">
          <Badge variant="success" className="w-fit">
            {t('home.trust.eyebrow')}
          </Badge>
          <h2 className="text-3xl font-semibold tracking-tight">{t('home.trust.title')}</h2>
          <p className="text-base text-muted-foreground">{t('home.trust.subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {pillars.map(({ key, icon: Icon }) => (
            <Card key={key} className="gap-4">
              <div className="flex size-11 items-center justify-center rounded-lg bg-muted text-foreground">
                <Icon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-semibold">{t(`home.trust.items.${key}.title`)}</h3>
                <p className="text-sm text-muted-foreground">
                  {t(`home.trust.items.${key}.description`)}
                </p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section className="glass-thick flex flex-col items-center gap-5 rounded-2xl p-8 text-center shadow-elevation-3 sm:p-12">
        <div className="flex max-w-xl flex-col gap-2">
          <h2 className="text-3xl font-semibold tracking-tight">{t('home.cta.title')}</h2>
          <p className="text-base text-muted-foreground">{t('home.cta.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            route="new_account.create"
            className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
          >
            {t('home.actions.createAccount')}
            <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
          </Link>
          <Link
            route="session.create"
            className={cn(buttonVariants({ variant: 'secondary', size: 'lg' }))}
          >
            {t('home.actions.signIn')}
          </Link>
        </div>
      </section>
    </>
  )
}
