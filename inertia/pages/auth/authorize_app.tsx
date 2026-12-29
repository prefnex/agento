import { useEffect } from 'react'
import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form, Link } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Button, buttonVariants } from '~/components/ui/button'
import { cn } from '~/lib/utils'
import { useTranslation } from '~/hooks/use_translation'

interface AuthorizeAppProps {
  email: string
  /** `null` when the address the app opened is not a valid request. */
  request: { state: string; code_challenge: string; code_challenge_method: string } | null
  /** Set once, right after the user approves. */
  callbackUrl: string | null
}

export default function AuthorizeApp({ email, request, callbackUrl }: AuthorizeAppProps) {
  const { t } = useTranslation()

  useEffect(() => {
    if (callbackUrl) {
      window.location.assign(callbackUrl)
    }
  }, [callbackUrl])

  const step = callbackUrl ? 'done' : request ? 'confirm' : 'invalid'

  return (
    <>
      <Head title={t(`auth.authorizeApp.${step}.title`)} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t(`auth.authorizeApp.${step}.title`)}</h1>
        <p className="text-sm text-muted-foreground">{t(`auth.authorizeApp.${step}.subtitle`)}</p>
      </div>

      {step === 'confirm' ? (
        <p className="mt-4 text-sm">
          {t('auth.authorizeApp.account')} <bdi className="font-medium break-all">{email}</bdi>
        </p>
      ) : null}

      {callbackUrl ? (
        <a href={callbackUrl} className={cn(buttonVariants({ size: 'lg' }), 'mt-6 w-full')}>
          {t('auth.authorizeApp.done.open')}
        </a>
      ) : null}

      {step === 'confirm' && request ? (
        <Form route="app.authorize.store" className="mt-6">
          {({ processing }) => (
            <>
              <input type="hidden" name="state" value={request.state} />
              <input type="hidden" name="code_challenge" value={request.code_challenge} />
              <input
                type="hidden"
                name="code_challenge_method"
                value={request.code_challenge_method}
              />
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={processing}
                aria-busy={processing}
              >
                {processing ? <Loader2 className="animate-spin" /> : null}
                {t('auth.authorizeApp.confirm.submit')}
              </Button>
            </>
          )}
        </Form>
      ) : null}

      {callbackUrl ? null : (
        <Link
          route="dashboard"
          className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'mt-2 w-full')}
        >
          {t('auth.authorizeApp.cancel')}
        </Link>
      )}
    </>
  )
}

AuthorizeApp.layout = [AuthLayout]
