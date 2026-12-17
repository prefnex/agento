import { Head } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { Button, buttonVariants } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { cn } from '~/lib/utils'
import { useTranslation } from '~/hooks/use_translation'
import type { InertiaProps } from '~/types'

type PageProps = InertiaProps<{ requestId: string }>

export default function ServerError({ requestId }: PageProps) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('errors.pages.server_error.title')} />

      <div className="flex min-h-dvh items-center justify-center px-4 py-10">
        <Card className="flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
          <p className="text-5xl font-semibold text-muted-foreground">500</p>
          <h1 className="text-xl font-semibold">{t('errors.pages.server_error.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('errors.pages.server_error.message')}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button type="button" onClick={() => window.location.reload()}>
              {t('errors.pages.server_error.retry')}
            </Button>
            <Link route="home" className={cn(buttonVariants({ variant: 'secondary' }))}>
              {t('errors.pages.server_error.back')}
            </Link>
          </div>
          <p className="text-xs text-muted-foreground" dir="auto">
            {t('errors.pages.server_error.reference', { id: requestId })}
          </p>
        </Card>
      </div>
    </>
  )
}
