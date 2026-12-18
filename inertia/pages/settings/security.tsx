import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Loader2 } from 'lucide-react'
import AppLayout from '~/layouts/app'
import SettingsShell from '~/components/common/settings_shell'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import ReauthDialog from '~/components/auth/reauth_dialog'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { useTranslation } from '~/hooks/use_translation'

interface SecuritySettingsProps {
  reauthFresh?: boolean
  mailConfigured?: boolean
}

export default function SecuritySettings({ reauthFresh = false }: SecuritySettingsProps) {
  const { t } = useTranslation()
  const [reauthOpen, setReauthOpen] = useState(false)

  return (
    <>
      <Head title={t('settings.security.title')} />

      <SettingsShell>
        <PageHeader title={t('settings.security.title')} />

        {reauthFresh ? (
          <Form route="settings.security.password.update">
            {({ errors, processing }) => (
              <div className="flex flex-col gap-6">
                <GroupedList title={t('settings.security.password.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="currentPassword">
                        {t('settings.security.password.currentPassword.label')}
                      </FieldLabel>
                      <PasswordInput
                        id="currentPassword"
                        name="currentPassword"
                        autoComplete="current-password"
                        aria-invalid={errors.currentPassword ? 'true' : 'false'}
                        aria-describedby={
                          errors.currentPassword ? 'currentPassword-error' : undefined
                        }
                        showLabel={t('auth.form.password.show')}
                        hideLabel={t('auth.form.password.hide')}
                      />
                      {errors.currentPassword && (
                        <FieldError id="currentPassword-error">{errors.currentPassword}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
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
                      {errors.password && (
                        <FieldError id="password-error">{errors.password}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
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
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {processing ? (
                      <>
                        <Loader2 className="animate-spin" />
                        {t('settings.security.password.submitting')}
                      </>
                    ) : (
                      t('settings.security.password.submit')
                    )}
                  </Button>
                </div>
              </div>
            )}
          </Form>
        ) : (
          <div className="flex flex-col gap-4">
            <Alert variant="warning">
              <AlertDescription>{t('settings.security.reauthPrompt')}</AlertDescription>
            </Alert>
            <div className="flex justify-end">
              <Button type="button" onClick={() => setReauthOpen(true)}>
                {t('settings.security.reauthButton')}
              </Button>
            </div>
          </div>
        )}

        <ReauthDialog open={reauthOpen} onOpenChange={setReauthOpen} />
      </SettingsShell>
    </>
  )
}

SecuritySettings.layout = [AppLayout]
