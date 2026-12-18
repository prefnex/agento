import { useEffect, useState } from 'react'
import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form, Link } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'

interface VerifyEmailProps {
  isAuthenticated?: boolean
}

export default function VerifyEmail({ isAuthenticated }: VerifyEmailProps) {
  const { t } = useTranslation()
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((current) => current - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  return (
    <>
      <Head title={t('auth.verifyEmail.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.verifyEmail.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.verifyEmail.subtitle')}</p>
      </div>

      <Alert variant="info" className="mt-6">
        <AlertDescription>{t('auth.verifyEmail.body')}</AlertDescription>
      </Alert>

      {isAuthenticated ? (
        <>
          <Form
            route="email_verification.resend"
            className="mt-6"
            onSuccess={() => setCooldown(60)}
          >
            {({ processing }) => (
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={processing || cooldown > 0}
                aria-busy={processing}
              >
                {processing ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {t('auth.verifyEmail.resending')}
                  </>
                ) : cooldown > 0 ? (
                  t('auth.verifyEmail.resendIn', { seconds: cooldown })
                ) : (
                  t('auth.verifyEmail.resend')
                )}
              </Button>
            )}
          </Form>

          <Form route="session.destroy" className="mt-2">
            <Button type="submit" variant="ghost" size="lg" className="w-full">
              {t('common.actions.signOut')}
            </Button>
          </Form>
        </>
      ) : (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link route="session.create" className="font-medium text-brand hover:underline">
            {t('auth.verifyEmail.backToLogin')}
          </Link>
        </p>
      )}
    </>
  )
}

VerifyEmail.layout = [AuthLayout]
