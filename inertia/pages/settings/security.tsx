import { useEffect, useState } from 'react'
import { router, usePage } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Copy, Download, Loader2 } from 'lucide-react'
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
import { Button, buttonVariants } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { urlFor } from '~/client'
import { cn } from '~/lib/utils'
import OtpInput from '~/components/auth/otp_input'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { formatDate } from '~/lib/format'
import { isPasskeySupported, passkeyErrorKey, registerPasskey } from '~/lib/passkey'
import PasswordInput from '~/components/auth/password_input'
import ScreenControlRow from '~/components/settings/screen_control_row'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type PasskeyRow = Data.Settings.SecuritySettings['passkeys'][number]
type DeviceRow = Data.Settings.SecuritySettings['devices'][number]

function formatRelativeTime(iso: string, locale: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (seconds < 60) {
    return formatter.format(-seconds, 'second')
  }
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) {
    return formatter.format(-minutes, 'minute')
  }
  const hours = Math.round(minutes / 60)
  if (hours < 24) {
    return formatter.format(-hours, 'hour')
  }
  const days = Math.round(hours / 24)
  if (days < 30) {
    return formatter.format(-days, 'day')
  }
  const months = Math.round(days / 30)
  if (months < 12) {
    return formatter.format(-months, 'month')
  }
  return formatter.format(-Math.round(months / 12), 'year')
}

export default function SecuritySettings({
  reauthFresh = false,
  twoFactorEnabled = false,
  remainingRecoveryCodes = 0,
  twoFactorMandatory = false,
  twoFactorSetup = null,
  twoFactorRecoveryCodes = null,
  passkeys = [],
  hasPasskeys = false,
  devices = [],
  vaultKey = { rotationState: 'idle', rotationDone: 0, rotationTotal: 0, hasVaultFiles: false },
}: Data.Settings.SecuritySettings) {
  const { t, locale } = useTranslation()
  const { assistantSummary } = usePage().props
  const [reauthOpen, setReauthOpen] = useState(false)
  const [addPasskeyOpen, setAddPasskeyOpen] = useState(false)
  const [passkeyName, setPasskeyName] = useState('')
  const [addPasskeyBusy, setAddPasskeyBusy] = useState(false)
  const [addPasskeyError, setAddPasskeyError] = useState<string | null>(null)
  const [passkeyToDelete, setPasskeyToDelete] = useState<PasskeyRow | null>(null)
  const [deviceToSignOut, setDeviceToSignOut] = useState<DeviceRow | null>(null)
  const [revokeOthersOpen, setRevokeOthersOpen] = useState(false)
  const [rotateVaultKeyOpen, setRotateVaultKeyOpen] = useState(false)

  // While a key rotation drains in the background, refresh the shared
  // settings props so the progress line follows the row counts.
  useEffect(() => {
    if (vaultKey.rotationState !== 'rotating') {
      return
    }
    const timer = setInterval(() => router.reload({ only: ['settingsData'] }), 5000)
    return () => clearInterval(timer)
  }, [vaultKey.rotationState])

  const requestRotateVaultKey = () => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setRotateVaultKeyOpen(true)
  }

  const requestSignOutDevice = (device: DeviceRow) => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setDeviceToSignOut(device)
  }

  const requestRevokeOthers = () => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setRevokeOthersOpen(true)
  }

  const openAddPasskey = () => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setAddPasskeyError(null)
    setAddPasskeyOpen(true)
  }

  const submitAddPasskey = async () => {
    setAddPasskeyError(null)
    if (!isPasskeySupported()) {
      setAddPasskeyError(t('auth.passkey.unsupported'))
      return
    }

    setAddPasskeyBusy(true)
    try {
      await registerPasskey(passkeyName)
      setAddPasskeyOpen(false)
      setPasskeyName('')
      router.reload()
    } catch (error) {
      setAddPasskeyError(t(`auth.passkey.${passkeyErrorKey(error)}`))
    } finally {
      setAddPasskeyBusy(false)
    }
  }

  const requestDeletePasskey = (passkey: PasskeyRow) => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setPasskeyToDelete(passkey)
  }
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
        <GroupedList title={t('settings.security.vaultKey.title')}>
          <GroupedListRow>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-medium">{t('settings.security.vaultKey.title')}</span>
              <p className="text-sm text-muted-foreground">
                {t('settings.security.vaultKey.description')}
              </p>
              {vaultKey.rotationState === 'rotating' ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  {t('settings.security.vaultKey.rotating', {
                    done: vaultKey.rotationDone,
                    total: vaultKey.rotationTotal,
                  })}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 flex-wrap gap-2">
              {reauthFresh ? (
                <a
                  href={urlFor('settings.security.vaultKey.export')}
                  className={cn(buttonVariants({ variant: 'secondary' }))}
                  aria-disabled={vaultKey.rotationState === 'rotating'}
                  onClick={(event) => {
                    if (vaultKey.rotationState === 'rotating') {
                      event.preventDefault()
                    }
                  }}
                >
                  {t('settings.security.vaultKey.export')}
                </a>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setReauthOpen(true)}>
                  {t('settings.security.vaultKey.export')}
                </Button>
              )}
              <Button
                type="button"
                variant="destructive"
                disabled={vaultKey.rotationState === 'rotating'}
                onClick={requestRotateVaultKey}
              >
                {t('settings.security.vaultKey.rotate')}
              </Button>
            </div>
          </GroupedListRow>
        </GroupedList>
      </div>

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

      <div className="flex flex-col gap-6">
        <GroupedList title={t('settings.security.passkeys.title')}>
          {passkeys.length === 0 ? (
            <GroupedListRow>
              <p className="text-sm text-muted-foreground">
                {t('settings.security.passkeys.empty')}
              </p>
            </GroupedListRow>
          ) : (
            passkeys.map((passkey) => (
              <GroupedListRow key={passkey.id}>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span dir="auto" className="truncate font-medium">
                    {passkey.name}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('settings.security.passkeys.added', {
                      date: formatDate(passkey.createdAt, locale),
                    })}
                    {' · '}
                    {passkey.lastUsedAt
                      ? t('settings.security.passkeys.lastUsed', {
                          date: formatDate(passkey.lastUsedAt, locale),
                        })
                      : t('settings.security.passkeys.neverUsed')}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => requestDeletePasskey(passkey)}
                >
                  {t('settings.security.passkeys.delete')}
                </Button>
              </GroupedListRow>
            ))
          )}

          <GroupedListRow>
            <div className="flex w-full justify-end">
              <Button type="button" onClick={openAddPasskey}>
                {t('settings.security.passkeys.add')}
              </Button>
            </div>
          </GroupedListRow>
        </GroupedList>
      </div>

      <div className="flex flex-col gap-6">
        <GroupedList title={t('settings.security.devices.title')}>
          {devices.map((device) => (
            <GroupedListRow key={device.id} className="flex-wrap">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  <span dir="auto" className="truncate">
                    {device.deviceLabel}
                  </span>
                  {device.isCurrent ? (
                    <Badge variant="brand">{t('settings.security.devices.current')}</Badge>
                  ) : null}
                </span>
                <span className="text-sm text-muted-foreground">
                  {device.approxLocation ?? t('settings.security.devices.unknown')}
                  {' · '}
                  {formatRelativeTime(device.lastUsedAt, locale)}
                  {' · '}
                  {t('settings.security.devices.signedIn', {
                    date: formatDate(device.signedInAt, locale),
                  })}
                </span>
              </div>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => requestSignOutDevice(device)}
              >
                {t('settings.security.devices.signOut')}
              </Button>
              {assistantSummary ? (
                <>
                  <ScreenControlRow device={device} assistant={assistantSummary} />
                  <ScreenControlRow kind="work" device={device} assistant={assistantSummary} />
                </>
              ) : null}
            </GroupedListRow>
          ))}

          {devices.length > 0 ? (
            <GroupedListRow>
              <div className="flex w-full justify-end">
                <Button type="button" variant="secondary" onClick={requestRevokeOthers}>
                  {t('settings.security.devices.revokeOthers')}
                </Button>
              </div>
            </GroupedListRow>
          ) : null}
        </GroupedList>

        <p className="text-xs text-muted-foreground">
          <a
            href="https://db-ip.com"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {t('settings.security.devices.attribution')}
          </a>
        </p>
      </div>

      <Dialog open={addPasskeyOpen} onOpenChange={setAddPasskeyOpen}>
        <DialogContent className="glass-thick max-w-md">
          <DialogHeader>
            <DialogTitle>{t('settings.security.passkeys.add')}</DialogTitle>
            <DialogDescription>{t('settings.security.passkeys.addSubtitle')}</DialogDescription>
          </DialogHeader>

          <div className="mt-4 flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="passkey-name">
                {t('settings.security.passkeys.nameLabel')}
              </FieldLabel>
              <Input
                id="passkey-name"
                type="text"
                dir="auto"
                value={passkeyName}
                placeholder={t('settings.security.passkeys.namePlaceholder')}
                disabled={addPasskeyBusy}
                onChange={(event) => setPasskeyName(event.target.value)}
              />
            </Field>

            {addPasskeyError ? (
              <Alert variant="destructive">
                <AlertDescription>{addPasskeyError}</AlertDescription>
              </Alert>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={addPasskeyBusy}
                onClick={() => setAddPasskeyOpen(false)}
              >
                {t('settings.security.passkeys.cancel')}
              </Button>
              <Button
                type="button"
                disabled={addPasskeyBusy}
                aria-busy={addPasskeyBusy}
                onClick={submitAddPasskey}
              >
                {addPasskeyBusy ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {t('settings.security.passkeys.adding')}
                  </>
                ) : (
                  t('settings.security.passkeys.addConfirm')
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={passkeyToDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPasskeyToDelete(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.security.passkeys.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.security.passkeys.deleteBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {passkeyToDelete ? (
            <Form
              route="settings.security.passkeys.destroy"
              routeParams={{ id: passkeyToDelete.id }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.security.passkeys.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {t('settings.security.passkeys.delete')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deviceToSignOut !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeviceToSignOut(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.security.devices.signOutTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.security.devices.signOutBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {deviceToSignOut ? (
            <Form
              route="settings.security.devices.destroy"
              routeParams={{ id: deviceToSignOut.id }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.security.devices.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {t('settings.security.devices.signOut')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={revokeOthersOpen} onOpenChange={setRevokeOthersOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.security.devices.revokeOthersTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.security.devices.revokeOthersBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Form route="settings.security.devices.revokeOthers">
            {({ processing }) => (
              <AlertDialogFooter>
                <AlertDialogCancel disabled={processing}>
                  {t('settings.security.devices.cancel')}
                </AlertDialogCancel>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={processing}
                  aria-busy={processing}
                >
                  {t('settings.security.devices.revokeOthers')}
                </Button>
              </AlertDialogFooter>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>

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
            <DialogDescription>{t('settings.security.twoFactor.setupSubtitle')}</DialogDescription>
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
                          describedById={errors.code ? 'two-factor-confirm-code-error' : undefined}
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

      <AlertDialog open={rotateVaultKeyOpen} onOpenChange={setRotateVaultKeyOpen}>
        <AlertDialogContent>
          <Form route="settings.security.vaultKey.rotate">
            {({ processing }) => (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('settings.security.vaultKey.rotateTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('settings.security.vaultKey.rotateBody')}
                  </AlertDialogDescription>
                </AlertDialogHeader>

                {vaultKey.hasVaultFiles ? (
                  <Field>
                    <div className="flex items-start gap-2">
                      <Checkbox
                        id="reencryptFiles"
                        name="reencryptFiles"
                        value="true"
                        className="mt-0.5"
                      />
                      <div className="flex flex-col gap-0.5">
                        <FieldLabel htmlFor="reencryptFiles" className="font-normal">
                          {t('settings.security.vaultKey.reencryptFiles')}
                        </FieldLabel>
                        <p className="text-sm text-muted-foreground">
                          {t('settings.security.vaultKey.reencryptFilesHint')}
                        </p>
                      </div>
                    </div>
                  </Field>
                ) : null}

                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.security.vaultKey.cancel')}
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
                        {t('settings.security.vaultKey.rotating', {
                          done: vaultKey.rotationDone,
                          total: vaultKey.rotationTotal,
                        })}
                      </>
                    ) : (
                      t('settings.security.vaultKey.rotateConfirm')
                    )}
                  </Button>
                </AlertDialogFooter>
              </>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>

      <ReauthDialog open={reauthOpen} onOpenChange={setReauthOpen} hasPasskeys={hasPasskeys} />
    </>
  )
}
