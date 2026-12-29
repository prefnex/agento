import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Fingerprint, Loader2 } from 'lucide-react'
import { Form, useRouter } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { isPasskeySupported, passkeyErrorKey, signInWithPasskey } from '~/lib/passkey'
import { Input } from '~/components/ui/input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import OtpInput from '~/components/auth/otp_input'
import { useTranslation } from '~/hooks/use_translation'

export default function TwoFactor() {
  const { t } = useTranslation()
  const router = useRouter()
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp')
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
      <Head title={t('auth.twoFactor.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.twoFactor.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.twoFactor.subtitle')}</p>
      </div>

      <Form route="two_factor.verify" className="mt-6">
        {({ errors, processing }) => (
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="two-factor-code">
                {mode === 'totp'
                  ? t('auth.twoFactor.codeLabel')
                  : t('auth.twoFactor.recoveryLabel')}
              </FieldLabel>

              {mode === 'totp' ? (
                <OtpInput
                  id="two-factor-code"
                  name="code"
                  autoFocus
                  disabled={processing}
                  invalid={Boolean(errors.code)}
                  describedById={errors.code ? 'two-factor-code-error' : undefined}
                  getDigitLabel={(index) => t('auth.twoFactor.digitLabel', { position: index + 1 })}
                />
              ) : (
                <Input
                  id="two-factor-code"
                  name="code"
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  autoFocus
                  disabled={processing}
                  placeholder={t('auth.twoFactor.recoveryPlaceholder')}
                  aria-invalid={errors.code ? 'true' : 'false'}
                  aria-describedby={errors.code ? 'two-factor-code-error' : undefined}
                />
              )}

              {errors.code && <FieldError id="two-factor-code-error">{errors.code}</FieldError>}
            </Field>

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
                  {t('auth.twoFactor.submitting')}
                </>
              ) : (
                t('auth.twoFactor.submit')
              )}
            </Button>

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

            <div className="flex justify-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={processing}
                onClick={() => setMode(mode === 'totp' ? 'recovery' : 'totp')}
              >
                {mode === 'totp' ? t('auth.twoFactor.useRecovery') : t('auth.twoFactor.useTotp')}
              </Button>
            </div>
          </div>
        )}
      </Form>
    </>
  )
}

TwoFactor.layout = [AuthLayout]
