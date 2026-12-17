import { Head } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { buttonVariants } from '~/components/ui/button'
import { cn } from '~/lib/utils'
import { useTranslation } from '~/hooks/use_translation'

export default function Home() {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('home.title')} />

      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-semibold">{t('home.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('home.description')}</p>
      </div>

      <div className="mt-6 flex flex-col gap-3">
        <Link
          route="session.create"
          className={cn(buttonVariants({ variant: 'default', size: 'default' }), 'w-full')}
        >
          {t('home.actions.signIn')}
        </Link>
        <Link
          route="new_account.create"
          className={cn(buttonVariants({ variant: 'secondary', size: 'default' }), 'w-full')}
        >
          {t('home.actions.createAccount')}
        </Link>
      </div>
    </>
  )
}

Home.layout = [AuthLayout]
