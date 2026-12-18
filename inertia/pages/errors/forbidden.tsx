import { Head } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { Card } from '~/components/ui/card'
import { buttonVariants } from '~/components/ui/button'
import { cn } from '~/lib/utils'
import { useTranslation } from '~/hooks/use_translation'

export default function Forbidden() {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('errors.pages.forbidden.title')} />

      <div className="flex min-h-dvh items-center justify-center px-4 py-10">
        <Card className="flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
          <p className="text-5xl font-semibold text-muted-foreground">403</p>
          <h1 className="text-xl font-semibold">{t('errors.pages.forbidden.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('errors.pages.forbidden.message')}</p>
          <Link route="home" className={cn(buttonVariants({ variant: 'default' }))}>
            {t('errors.pages.forbidden.back')}
          </Link>
        </Card>
      </div>
    </>
  )
}
