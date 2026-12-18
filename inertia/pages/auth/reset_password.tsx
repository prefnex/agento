import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Button } from '~/components/ui/button'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { useTranslation } from '~/hooks/use_translation'

export default function ResetPassword({ token }: { token: string }) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('auth.resetPassword.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.resetPassword.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.resetPassword.subtitle')}</p>
      </div>

      <Form route="password_reset.update" className="mt-6">
        {({ errors, processing }) => (
          <div className="flex flex-col gap-4">
            <input type="hidden" name="token" value={token} readOnly />

            <Field>
              <FieldLabel htmlFor="password">{t('auth.form.password.label')}</FieldLabel>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="new-password"
                aria-invalid={errors.password ? 'true' : 'false'}
                aria-describedby={errors.password ? 'password-error' : undefined}
                showLabel={t('auth.form.password.show')}
                hideLabel={t('auth.form.password.hide')}
              />
              {errors.password && <FieldError id="password-error">{errors.password}</FieldError>}
            </Field>

            <Field>
              <FieldLabel htmlFor="passwordConfirmation">
                {t('auth.form.passwordConfirmation.label')}
              </FieldLabel>
              <PasswordInput
                id="passwordConfirmation"
                name="passwordConfirmation"
                autoComplete="new-password"
                aria-invalid={errors.passwordConfirmation ? 'true' : 'false'}
                aria-describedby={
                  errors.passwordConfirmation ? 'passwordConfirmation-error' : undefined
                }
                showLabel={t('auth.form.password.show')}
                hideLabel={t('auth.form.password.hide')}
              />
              {errors.passwordConfirmation && (
                <FieldError id="passwordConfirmation-error">
                  {errors.passwordConfirmation}
                </FieldError>
              )}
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
                  {t('auth.resetPassword.submitting')}
                </>
              ) : (
                t('auth.resetPassword.submit')
              )}
            </Button>
          </div>
        )}
      </Form>
    </>
  )
}

ResetPassword.layout = [AuthLayout]
