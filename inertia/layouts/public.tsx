import { type ReactNode } from 'react'
import FlashToasts from '~/components/common/flash_toasts'
import LocaleSwitcher from '~/components/common/locale_switcher'
import Logo from '~/components/common/logo'
import ModeSwitcher from '~/components/common/mode_switcher'
import LandingHeader from '~/components/landing/landing_header'
import { useTranslation } from '~/hooks/use_translation'

export default function PublicLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-background text-base">
      <LandingHeader />

      <main className="flex-1">{children}</main>

      <footer className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-5 border-t border-border py-7 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Logo size={22} />
            <span className="font-semibold">{t('common.product.name')}</span>
            <span className="text-muted-foreground">{t('home.footer.tagline')}</span>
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
