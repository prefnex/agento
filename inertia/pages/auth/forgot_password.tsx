import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form, Link } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import { useTranslation } from '~/hooks/use_translation'

export default function ForgotPassword() {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('auth.forgotPassword.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.forgotPassword.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.forgotPassword.subtitle')}</p>
      </div>

      <Form route="password_reset.send" className="mt-6">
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
                  {t('auth.forgotPassword.submitting')}
                </>
              ) : (
                t('auth.forgotPassword.submit')
              )}
            </Button>
          </div>
        )}
      </Form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link route="session.create" className="font-medium text-brand hover:underline">
          {t('auth.forgotPassword.backToLogin')}
        </Link>
      </p>
    </>
  )
}

ForgotPassword.layout = [AuthLayout]
