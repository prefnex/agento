import { ArrowRight } from 'lucide-react'
import { Head } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import PublicLayout from '~/layouts/public'
import HeroPreview from '~/components/landing/hero_preview'
import KeyPoints from '~/components/landing/key_points'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export default function Home({ registrationOpen = true }: { registrationOpen?: boolean }) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('home.title')} />

      <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-6">
          <div className="flex flex-col gap-3">
            <h1 className="text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
              {t('home.hero.title')}
            </h1>
            <p className="text-lg text-muted-foreground">{t('home.hero.description')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {registrationOpen ? (
              <Link
                route="new_account.create"
                className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
              >
                {t('home.actions.createAccount')}
                <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            ) : null}
            <Link
              route="session.create"
              className={cn(
                buttonVariants({ variant: registrationOpen ? 'secondary' : 'default', size: 'lg' })
              )}
            >
              {t('home.actions.signIn')}
            </Link>
          </div>
        </div>

        <div className="lg:col-span-6">
          <HeroPreview />
        </div>
      </section>

      <KeyPoints />

      <section className="flex flex-col items-center gap-5 text-center">
        <h2 className="text-2xl font-semibold">{t('home.closing.title')}</h2>
        {registrationOpen ? (
          <Link
            route="new_account.create"
            className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
          >
            {t('home.actions.createAccount')}
          </Link>
        ) : (
          <Link
            route="session.create"
            className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
          >
            {t('home.actions.signIn')}
          </Link>
        )}
      </section>
    </>
  )
}

Home.layout = [PublicLayout]
