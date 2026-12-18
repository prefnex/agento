import { useState } from 'react'
import { router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Fingerprint, Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { isPasskeySupported, passkeyErrorKey, reauthWithPasskey } from '~/lib/passkey'
import { useTranslation } from '~/hooks/use_translation'

export default function ReauthDialog({
  open,
  onOpenChange,
  hasPasskeys = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hasPasskeys?: boolean
}) {
  const { t } = useTranslation()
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
      await reauthWithPasskey()
      onOpenChange(false)
      router.reload()
    } catch (error) {
      setPasskeyError(t(`auth.passkey.${passkeyErrorKey(error)}`))
    } finally {
      setPasskeyBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-thick max-w-md">
        <DialogHeader>
          <DialogTitle>{t('auth.reauth.title')}</DialogTitle>
          <DialogDescription>{t('auth.reauth.subtitle')}</DialogDescription>
        </DialogHeader>
        <DialogClose aria-label={t('common.actions.close')} />

        <Form route="settings.reauth.store" className="mt-4" onSuccess={() => onOpenChange(false)}>
          {({ errors, processing }) => (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="reauth-password">{t('auth.form.password.label')}</FieldLabel>
                <PasswordInput
                  id="reauth-password"
                  name="password"
                  autoComplete="current-password"
                  aria-invalid={errors.password ? 'true' : 'false'}
                  aria-describedby={errors.password ? 'reauth-password-error' : undefined}
                  showLabel={t('auth.form.password.show')}
                  hideLabel={t('auth.form.password.hide')}
                />
                {errors.password && (
                  <FieldError id="reauth-password-error">{errors.password}</FieldError>
                )}
              </Field>

              <div className="flex justify-end gap-2">
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {processing ? (
                    <>
                      <Loader2 className="animate-spin" />
                      {t('auth.reauth.submitting')}
                    </>
                  ) : (
                    t('auth.reauth.confirm')
                  )}
                </Button>
              </div>
            </div>
          )}
        </Form>

        {hasPasskeys ? (
          <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={passkeyBusy}
              aria-busy={passkeyBusy}
              onClick={handlePasskey}
            >
              <Fingerprint aria-hidden="true" />
              {t('auth.passkey.verifyButton')}
            </Button>

            {passkeyError ? (
              <Alert variant="destructive">
                <AlertDescription>{passkeyError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
