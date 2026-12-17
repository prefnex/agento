import { type ReactNode } from 'react'
import Logo from '~/components/common/logo'
import FlashToasts from '~/components/common/flash_toasts'
import LocaleSwitcher from '~/components/common/locale_switcher'
import ModeSwitcher from '~/components/common/mode_switcher'
import { useTranslation } from '~/hooks/use_translation'

export default function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <div className="flex items-center gap-2">
          <Logo size={28} />
          <span className="text-xl font-semibold">{t('common.product.name')}</span>
        </div>

        <main className="glass-thick w-full rounded-2xl p-8 text-card-foreground shadow-elevation-3">
          {children}
        </main>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <LocaleSwitcher />
          <ModeSwitcher />
        </div>
      </div>
      <FlashToasts />
    </div>
  )
}
