import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Loader2 } from 'lucide-react'
import AuthLayout from '~/layouts/auth'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'

export default function ClosedAccount({ purgeAfter = null }: { purgeAfter?: string | null }) {
  const { t, locale } = useTranslation()

  return (
    <>
      <Head title={t('account.closed.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('account.closed.heading')}</h1>
        <p className="text-sm text-muted-foreground">{t('account.closed.body')}</p>
        {purgeAfter ? (
          <p className="text-sm text-muted-foreground">
            {t('account.closed.purgeAfter', { date: formatDate(purgeAfter, locale) })}
          </p>
        ) : null}
      </div>

      <Form route="account.closed.reopen" className="mt-6">
        {({ processing }) => (
          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={processing}
            aria-busy={processing}
          >
            {processing ? (
              <>
                <Loader2 className="animate-spin" />
                {t('account.closed.reopening')}
              </>
            ) : (
              t('account.closed.reopen')
            )}
          </Button>
        )}
      </Form>

      <Form route="session.destroy" className="mt-2">
        <Button type="submit" variant="ghost" size="lg" className="w-full">
          {t('account.closed.signOut')}
        </Button>
      </Form>
    </>
  )
}

ClosedAccount.layout = [AuthLayout]
