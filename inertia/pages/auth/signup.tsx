import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form, Link } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { Checkbox } from '~/components/ui/checkbox'
import { useTranslation } from '~/hooks/use_translation'

interface SignupLegalProps {
  /** Optional admission token carried from `GET /signup?token=...` (EXT-13). */
  token?: string | null
  legal?: {
    minimumAge: number
    requireTerms: boolean
    termsUrl: string | null
    privacyUrl: string | null
  }
}

export default function Signup({ legal, token }: SignupLegalProps) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('auth.signup.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.signup.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.signup.subtitle')}</p>
      </div>

      <Form route="new_account.store" className="mt-6">
        {({ errors, processing }) => (
          <div className="flex flex-col gap-4">
            {token ? <input type="hidden" name="token" value={token} readOnly /> : null}
            <Field>
              <FieldLabel htmlFor="fullName">{t('auth.form.fullName.label')}</FieldLabel>
              <Input
                id="fullName"
                name="fullName"
                type="text"
                dir="auto"
                autoComplete="name"
                placeholder={t('auth.form.fullName.placeholder')}
                aria-invalid={errors.fullName ? 'true' : 'false'}
                aria-describedby={errors.fullName ? 'fullName-error' : undefined}
              />
              {errors.fullName && <FieldError id="fullName-error">{errors.fullName}</FieldError>}
            </Field>

            <Field>
              <FieldLabel htmlFor="email">{t('auth.form.email.label')}</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                dir="auto"
                autoComplete="email"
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

            <Field>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="ageConfirmed"
                  name="ageConfirmed"
                  value="true"
                  className="mt-0.5"
                  aria-invalid={errors.ageConfirmed ? 'true' : 'false'}
                  aria-describedby={errors.ageConfirmed ? 'ageConfirmed-error' : undefined}
                />
                <FieldLabel htmlFor="ageConfirmed" className="font-normal leading-snug">
                  {t('auth.form.ageConfirmed.label', { age: legal?.minimumAge ?? 18 })}
                </FieldLabel>
              </div>
              {errors.ageConfirmed && (
                <FieldError id="ageConfirmed-error">{errors.ageConfirmed}</FieldError>
              )}
            </Field>

            {legal?.requireTerms === true && (
              <Field>
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="termsAccepted"
                    name="termsAccepted"
                    value="true"
                    className="mt-0.5"
                    aria-invalid={errors.termsAccepted ? 'true' : 'false'}
                    aria-describedby={errors.termsAccepted ? 'termsAccepted-error' : undefined}
                  />
                  <FieldLabel htmlFor="termsAccepted" className="font-normal leading-snug">
                    {t('auth.form.termsAccepted.prefix')}{' '}
                    {legal.termsUrl ? (
                      <a
                        href={legal.termsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-brand underline-offset-4 hover:underline"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {t('auth.form.termsAccepted.termsLink')}
                      </a>
                    ) : (
                      t('auth.form.termsAccepted.termsLink')
                    )}{' '}
                    {t('auth.form.termsAccepted.and')}{' '}
                    {legal.privacyUrl ? (
                      <a
                        href={legal.privacyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-brand underline-offset-4 hover:underline"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {t('auth.form.termsAccepted.privacyLink')}
                      </a>
                    ) : (
                      t('auth.form.termsAccepted.privacyLink')
                    )}
                    {t('auth.form.termsAccepted.suffix')}
                  </FieldLabel>
                </div>
                {errors.termsAccepted && (
                  <FieldError id="termsAccepted-error">{errors.termsAccepted}</FieldError>
                )}
              </Field>
            )}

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
                  {t('auth.signup.submitting')}
                </>
              ) : (
                t('auth.signup.submit')
              )}
            </Button>
          </div>
        )}
      </Form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t('auth.signup.hasAccount')}{' '}
        <Link route="session.create" className="font-medium text-brand hover:underline">
          {t('auth.signup.signIn')}
        </Link>
      </p>
    </>
  )
}

Signup.layout = [AuthLayout]
