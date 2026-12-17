import { ArrowRight, Sparkles } from 'lucide-react'
import { Head } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import PublicLayout from '~/layouts/public'
import HeroPreview from '~/components/landing/hero_preview'
import ThemeTasteBar from '~/components/landing/theme_taste_bar'
import FeatureGrid from '~/components/landing/feature_grid'
import TrustSection from '~/components/landing/trust_section'
import { Badge } from '~/components/ui/badge'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export default function Home() {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('home.title')} />

      <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-6">
          <Badge variant="brand" className="w-fit">
            <Sparkles aria-hidden="true" />
            {t('home.hero.badge')}
          </Badge>

          <div className="flex flex-col gap-3">
            <h1 className="text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
              {t('home.hero.title')}
            </h1>
            <p className="text-base text-muted-foreground sm:text-lg">
              {t('home.hero.description')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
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
        </div>

        <div className="lg:col-span-6">
          <HeroPreview />
        </div>
      </section>

      <ThemeTasteBar />

      <FeatureGrid />

      <TrustSection />
    </>
  )
}

Home.layout = [PublicLayout]
