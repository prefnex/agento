import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Copy, Download, Loader2 } from 'lucide-react'
import AppLayout from '~/layouts/app'
import SettingsShell from '~/components/common/settings_shell'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import ReauthDialog from '~/components/auth/reauth_dialog'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import OtpInput from '~/components/auth/otp_input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import PasswordInput from '~/components/auth/password_input'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

export default function SecuritySettings({
  reauthFresh = false,
  twoFactorEnabled = false,
  remainingRecoveryCodes = 0,
  twoFactorMandatory = false,
  twoFactorSetup = null,
  twoFactorRecoveryCodes = null,
}: Data.Settings.SecuritySettings) {
  const { t } = useTranslation()
  const [reauthOpen, setReauthOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [setupDismissed, setSetupDismissed] = useState(false)
  const [previousSetup, setPreviousSetup] = useState(twoFactorSetup)
  const [codesDismissed, setCodesDismissed] = useState(false)
  const [previousCodes, setPreviousCodes] = useState(twoFactorRecoveryCodes)

  // The one-time setup/recovery dialogs open when their flash prop
  // arrives after the redirect, and stay closed once dismissed until a
  // new value arrives (derived during render, not in an effect).
  if (previousSetup !== twoFactorSetup) {
    setPreviousSetup(twoFactorSetup)
    if (twoFactorSetup) {
      setSetupDismissed(false)
    }
  }
  if (previousCodes !== twoFactorRecoveryCodes) {
    setPreviousCodes(twoFactorRecoveryCodes)
    if (twoFactorRecoveryCodes) {
      setCodesDismissed(false)
    }
  }
  const setupOpen = Boolean(twoFactorSetup) && !setupDismissed
  const codesOpen = Boolean(twoFactorRecoveryCodes) && !codesDismissed

  const copyRecoveryCodes = () => {
    if (!twoFactorRecoveryCodes) {
      return
    }
    void navigator.clipboard.writeText(twoFactorRecoveryCodes.join('\n')).catch(() => undefined)
  }

  const downloadRecoveryCodes = () => {
    if (!twoFactorRecoveryCodes) {
      return
    }
    const blob = new Blob([twoFactorRecoveryCodes.join('\n')], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'agento-recovery-codes.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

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

        <div className="flex flex-col gap-6">
          <GroupedList title={t('settings.security.twoFactor.title')}>
            <GroupedListRow>
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t('settings.security.twoFactor.title')}</span>
                  <Badge variant={twoFactorEnabled ? 'success' : 'neutral'}>
                    {twoFactorEnabled
                      ? t('settings.security.twoFactor.enabled')
                      : t('settings.security.twoFactor.disabled')}
                  </Badge>
                  {twoFactorMandatory && (
                    <Badge variant="warning">{t('settings.security.twoFactor.mandatory')}</Badge>
                  )}
                </div>
                {twoFactorEnabled && (
                  <p className="text-sm text-muted-foreground">
                    {t('settings.security.twoFactor.remainingCodes', {
                      count: remainingRecoveryCodes,
                    })}
                  </p>
                )}
                {twoFactorMandatory && (
                  <p className="text-sm text-muted-foreground">
                    {t('settings.security.twoFactorMandatory')}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                {!twoFactorEnabled ? (
                  reauthFresh ? (
                    <Form route="settings.security.twoFactor.setup">
                      {({ processing }) => (
                        <Button type="submit" disabled={processing} aria-busy={processing}>
                          {processing ? (
                            <>
                              <Loader2 className="animate-spin" />
                              {t('settings.security.twoFactor.confirming')}
                            </>
                          ) : (
                            t('settings.security.twoFactor.setup')
                          )}
                        </Button>
                      )}
                    </Form>
                  ) : (
                    <Button type="button" onClick={() => setReauthOpen(true)}>
                      {t('settings.security.twoFactor.setup')}
                    </Button>
                  )
                ) : (
                  <>
                    {reauthFresh ? (
                      <Form route="settings.security.twoFactor.recoveryCodes">
                        {({ processing }) => (
                          <Button
                            type="submit"
                            variant="secondary"
                            disabled={processing}
                            aria-busy={processing}
                          >
                            {processing ? (
                              <>
                                <Loader2 className="animate-spin" />
                                {t('settings.security.twoFactor.regenerating')}
                              </>
                            ) : (
                              t('settings.security.twoFactor.regenerate')
                            )}
                          </Button>
                        )}
                      </Form>
                    ) : (
                      <Button type="button" variant="secondary" onClick={() => setReauthOpen(true)}>
                        {t('settings.security.twoFactor.regenerate')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={twoFactorMandatory}
                      onClick={() => setDisableOpen(true)}
                    >
                      {t('settings.security.twoFactor.disable')}
                    </Button>
                  </>
                )}
              </div>
            </GroupedListRow>
          </GroupedList>
        </div>

        <Dialog
          open={setupOpen}
          onOpenChange={(open) => {
            if (!open) {
              setSetupDismissed(true)
            }
          }}
        >
          <DialogContent className="glass-thick max-w-md">
            <DialogHeader>
              <DialogTitle>{t('settings.security.twoFactor.setupTitle')}</DialogTitle>
              <DialogDescription>
                {t('settings.security.twoFactor.setupSubtitle')}
              </DialogDescription>
            </DialogHeader>

            {twoFactorSetup ? (
              <div className="mt-4 flex flex-col items-center gap-4">
                <div
                  className="flex items-center justify-center rounded-xl bg-card p-3 [&>svg]:size-44"
                  // QR SVG is generated locally from the otpauth URI (UI-04).
                  dangerouslySetInnerHTML={{ __html: twoFactorSetup.qrSvg }}
                />
                <div className="flex w-full flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t('settings.security.twoFactor.manualKey')}
                  </span>
                  <p dir="ltr" className="text-center font-mono text-sm tracking-widest select-all">
                    {twoFactorSetup.manualSecret}
                  </p>
                </div>

                <Form route="settings.security.twoFactor.confirm" className="w-full">
                  {({ errors, processing }) => (
                    <div className="flex flex-col gap-4">
                      <Field>
                        <FieldLabel htmlFor="two-factor-confirm-code">
                          {t('settings.security.twoFactor.confirmCodeLabel')}
                        </FieldLabel>
                        <div dir="ltr">
                          <OtpInput
                            id="two-factor-confirm-code"
                            name="code"
                            autoFocus
                            disabled={processing}
                            invalid={Boolean(errors.code)}
                            describedById={
                              errors.code ? 'two-factor-confirm-code-error' : undefined
                            }
                            getDigitLabel={(index) =>
                              t('auth.twoFactor.digitLabel', { position: index + 1 })
                            }
                          />
                        </div>
                        {errors.code && (
                          <FieldError id="two-factor-confirm-code-error">{errors.code}</FieldError>
                        )}
                      </Field>

                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setSetupDismissed(true)}
                          disabled={processing}
                        >
                          {t('settings.security.twoFactor.cancel')}
                        </Button>
                        <Button type="submit" disabled={processing} aria-busy={processing}>
                          {processing ? (
                            <>
                              <Loader2 className="animate-spin" />
                              {t('settings.security.twoFactor.confirming')}
                            </>
                          ) : (
                            t('settings.security.twoFactor.confirm')
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </Form>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>

        <Dialog
          open={codesOpen}
          onOpenChange={(open) => {
            if (!open) {
              setCodesDismissed(true)
            }
          }}
        >
          <DialogContent className="glass-thick max-w-md">
            <DialogHeader>
              <DialogTitle>{t('settings.security.twoFactor.recoveryCodesTitle')}</DialogTitle>
              <DialogDescription>
                {t('settings.security.twoFactor.recoveryCodesBody')}
              </DialogDescription>
            </DialogHeader>

            {twoFactorRecoveryCodes ? (
              <div className="mt-4 flex flex-col gap-4">
                <ul
                  dir="ltr"
                  className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-sm select-all"
                >
                  {twoFactorRecoveryCodes.map((code) => (
                    <li key={code}>{code}</li>
                  ))}
                </ul>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={copyRecoveryCodes}>
                    <Copy aria-hidden="true" />
                    {t('common.actions.copy')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={downloadRecoveryCodes}>
                    <Download aria-hidden="true" />
                    {t('common.actions.download')}
                  </Button>
                  <Button type="button" onClick={() => setCodesDismissed(true)}>
                    {t('settings.security.twoFactor.recoveryCodesDone')}
                  </Button>
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>

        <AlertDialog open={disableOpen} onOpenChange={setDisableOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('settings.security.twoFactor.disableTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('settings.security.twoFactor.disableBody')}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <Form route="settings.security.twoFactor.destroy" method="delete">
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.security.twoFactor.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {processing ? (
                      <>
                        <Loader2 className="animate-spin" />
                        {t('settings.security.twoFactor.disabling')}
                      </>
                    ) : (
                      t('settings.security.twoFactor.disableConfirm')
                    )}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          </AlertDialogContent>
        </AlertDialog>

        <ReauthDialog open={reauthOpen} onOpenChange={setReauthOpen} />
      </SettingsShell>
    </>
  )
}

SecuritySettings.layout = [AppLayout]
