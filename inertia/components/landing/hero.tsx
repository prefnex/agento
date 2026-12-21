import { useState } from 'react'
import AppIcon, { type AppIconKind } from '~/components/landing/app_brand_icons'
import AssistantSphere from '~/components/landing/assistant_sphere'
import StartLink from '~/components/landing/start_link'
import { Badge } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

const WORKS_WITH: AppIconKind[] = ['gmail', 'calendar', 'drive', 'notion', 'telegram']

type Decision = 'pending' | 'approved' | 'rejected'

export default function Hero() {
  const { t } = useTranslation()
  const [decision, setDecision] = useState<Decision>('pending')

  return (
    <section className="landing-hero">
      <div className="landing-hero-inner flex flex-col items-center px-4 pt-6 pb-10 sm:px-6 lg:block lg:pt-26 lg:pb-0">
        <div className="landing-hero-text relative z-10 flex max-w-2xl flex-col items-center gap-4 text-center sm:gap-6 lg:items-start lg:text-start">
          <h1 className="landing-hero-title font-semibold tracking-tight">
            <span className="block">{t('home.hero.titleStart')}</span>{' '}
            <span className="block">{t('home.hero.titleMiddle')}</span>{' '}
            <span className="block">{t('home.hero.titleEnd')}</span>
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground lg:text-xl lg:leading-relaxed">
            {t('home.hero.description')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <StartLink size="lg" />
            <a href="#try" className={cn(buttonVariants({ variant: 'secondary', size: 'lg' }))}>
              {t('home.hero.seeHow')}
            </a>
          </div>
        </div>

        <div className="relative z-10 order-3 mt-8 flex items-center gap-3 text-muted-foreground sm:gap-4 lg:mt-20">
          <span>{t('home.hero.worksWith')}</span>
          <div
            role="img"
            aria-label={t('home.hero.worksWithList')}
            className="flex items-center gap-2.5 sm:gap-3.5"
          >
            {WORKS_WITH.map((kind) => (
              <AppIcon key={kind} kind={kind} className="size-9 sm:size-10" />
            ))}
          </div>
        </div>

        <div className="landing-hero-art order-2 mt-6 sm:mt-9 lg:mt-0">
          <AssistantSphere />
          <p className="landing-hero-ask rounded-2xl rounded-ee-sm bg-card/85 px-4.5 py-3 shadow-elevation-2 sm:px-6 sm:py-4 sm:text-lg">
            {t('home.hero.ask')}
          </p>
          <div className="landing-hero-card glass-thick flex flex-col gap-3 rounded-2xl p-4.5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b className="text-base font-semibold sm:text-lg">{t('home.hero.approval.title')}</b>
              <span aria-live="polite">
                {decision === 'pending' ? (
                  <Badge variant="brand">{t('home.approval.pending')}</Badge>
                ) : decision === 'approved' ? (
                  <Badge variant="success">{t('home.approval.approved')}</Badge>
                ) : (
                  <Badge variant="destructive">{t('home.approval.rejected')}</Badge>
                )}
              </span>
            </div>
            <p>{t('home.hero.approval.body')}</p>
            <div className="flex items-center gap-2">
              {decision === 'pending' ? (
                <>
                  <Button type="button" onClick={() => setDecision('approved')}>
                    {t('home.approval.approve')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setDecision('rejected')}>
                    {t('home.approval.reject')}
                  </Button>
                </>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setDecision('pending')}>
                  {t('home.approval.again')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
