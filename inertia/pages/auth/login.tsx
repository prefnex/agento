import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Fingerprint, Loader2 } from 'lucide-react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { isPasskeySupported, passkeyErrorKey, signInWithPasskey } from '~/lib/passkey'
import { Input } from '~/components/ui/input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { useTranslation } from '~/hooks/use_translation'

export default function Login({
  registrationOpen = true,
  mailConfigured = false,
}: {
  registrationOpen?: boolean
  mailConfigured?: boolean
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [passkeyError, setPasskeyError] = useState<string | null>(null)

  const handlePasskey = async () => {
    setPasskeyError(null)
    if (!isPasskeySupported()) {
      setPasskeyError(t('auth.passkey.unsupported'))
      return
    }

    setPasskeyBusy(true)
    try {
      const returnTo = await signInWithPasskey()
      if (returnTo) {
        // It may lead out of the site, which a visit can't follow.
        window.location.assign(returnTo)
      } else {
        router.visit({ route: 'dashboard' })
      }
    } catch (error) {
      setPasskeyError(t(`auth.passkey.${passkeyErrorKey(error)}`))
    } finally {
      setPasskeyBusy(false)
    }
  }

  return (
    <>
      <Head title={t('auth.login.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.login.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.login.subtitle')}</p>
      </div>

      <Form route="session.store" className="mt-6">
        {({ errors, processing }) => (
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="email">{t('auth.form.email.label')}</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                dir="auto"
                autoComplete="username"
                placeholder={t('auth.form.email.placeholder')}
                aria-invalid={errors.email ? 'true' : 'false'}
                aria-describedby={errors.email ? 'email-error' : undefined}
              />
              {errors.email && <FieldError id="email-error">{errors.email}</FieldError>}
            </Field>

            <Field>
              <FieldLabel htmlFor="password">{t('auth.form.password.label')}</FieldLabel>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                aria-invalid={errors.password ? 'true' : 'false'}
                aria-describedby={errors.password ? 'password-error' : undefined}
                showLabel={t('auth.form.password.show')}
                hideLabel={t('auth.form.password.hide')}
              />
              {errors.password && <FieldError id="password-error">{errors.password}</FieldError>}
            </Field>

            {mailConfigured ? (
              <div className="flex justify-end">
                <Link
                  route="password_reset.forgot"
                  className="text-sm font-medium text-brand hover:underline"
                >
                  {t('auth.login.forgotPassword')}
                </Link>
              </div>
            ) : null}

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
                  {t('auth.login.submitting')}
                </>
              ) : (
                t('auth.login.submit')
              )}
            </Button>
          </div>
        )}
      </Form>

      <div className="mt-4 flex flex-col gap-3">
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="w-full"
          disabled={passkeyBusy}
          aria-busy={passkeyBusy}
          onClick={handlePasskey}
        >
          <Fingerprint aria-hidden="true" />
          {t('auth.passkey.button')}
        </Button>

        {passkeyError ? (
          <Alert variant="destructive">
            <AlertDescription>{passkeyError}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {registrationOpen ? (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          {t('auth.login.noAccount')}{' '}
          <Link route="new_account.create" className="font-medium text-brand hover:underline">
            {t('auth.login.createAccount')}
          </Link>
        </p>
      ) : null}
    </>
  )
}

Login.layout = [AuthLayout]
