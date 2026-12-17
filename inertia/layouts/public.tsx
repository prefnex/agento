import { type ReactNode } from 'react'
import { Link } from '@adonisjs/inertia/react'
import Logo from '~/components/common/logo'
import FlashToasts from '~/components/common/flash_toasts'
import LocaleSwitcher from '~/components/common/locale_switcher'
import ModeSwitcher from '~/components/common/mode_switcher'
import { buttonVariants } from '~/components/ui/button'
import { Separator } from '~/components/ui/separator'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export default function PublicLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="sticky top-4 z-20 mx-auto w-full max-w-5xl px-4 sm:px-6">
        <header className="glass-regular flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <Logo size={26} />
            <span className="text-lg font-semibold tracking-tight">{t('common.product.name')}</span>
          </div>

          <nav aria-label={t('home.nav.label')} className="hidden items-center gap-1 md:flex">
            <a
              href="#how-it-works"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              {t('home.nav.howItWorks')}
            </a>
            <a
              href="#capabilities"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              {t('home.nav.capabilities')}
            </a>
            <a href="#privacy" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}>
              {t('home.nav.privacy')}
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 lg:flex">
              <LocaleSwitcher />
              <ModeSwitcher />
            </div>
            <Link
              route="session.create"
              className={cn(buttonVariants({ variant: 'ghost', size: 'default' }))}
            >
              {t('home.actions.signIn')}
            </Link>
            <Link
              route="new_account.create"
              className={cn(buttonVariants({ variant: 'default', size: 'default' }))}
            >
              {t('home.actions.createAccount')}
            </Link>
          </div>
        </header>
      </div>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-4 py-10 sm:px-6 sm:py-14">
        {children}
      </main>

      <footer className="mx-auto w-full max-w-5xl px-4 pb-10 sm:px-6">
        <Separator className="mb-8" />
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Logo size={22} />
              <span className="text-base font-semibold">{t('common.product.name')}</span>
            </div>
            <p className="text-sm text-muted-foreground">{t('home.footer.tagline')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LocaleSwitcher />
            <ModeSwitcher />
          </div>
        </div>
      </footer>

      <FlashToasts />
    </div>
  )
}
