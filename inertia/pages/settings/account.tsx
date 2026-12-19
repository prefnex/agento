import { useEffect, useState } from 'react'
import { router, usePage } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Loader2 } from 'lucide-react'
import ReauthDialog from '~/components/auth/reauth_dialog'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Avatar } from '~/components/ui/avatar'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Field, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'

export default function AccountSettings({
  timezones,
  reauthFresh = false,
  mailConfigured = false,
  hasPasskeys = false,
  status = 'active',
  pausedUntil = null,
  closureGraceDays = 30,
  telegramIdentity = null,
  telegramBotUsername = null,
  telegramLinkCode = null,
}: Data.Settings.AccountSettings) {
  const { t, locale } = useTranslation()
  const page = usePage()
  const user = page.props.user
  const [reauthOpen, setReauthOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [unlinkOpen, setUnlinkOpen] = useState(false)
  const paused = status === 'paused'

  // K035: the link code lives 10 minutes; tick the countdown down to the
  // server-stamped expiry so the page can offer regeneration in place.
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    telegramLinkCode
      ? Math.max(
          0,
          Math.floor((new Date(telegramLinkCode.expiresAt).getTime() - Date.now()) / 1000)
        )
      : 0
  )
  useEffect(() => {
    if (!telegramLinkCode) {
      return
    }
    const expiresAtMs = new Date(telegramLinkCode.expiresAt).getTime()
    const tick = () =>
      setRemainingSeconds(Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [telegramLinkCode])
  const countdown =
    remainingSeconds > 0
      ? `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`
      : null

  const requestClose = () => {
    if (!reauthFresh) {
      setReauthOpen(true)
      return
    }
    setCloseOpen(true)
  }

  return (
    <>
      <PageHeader title={t('settings.title')} />

      <Form route="settings.account.update">
        {({ errors, processing }) => (
          <div className="flex flex-col gap-6">
            <GroupedList title={t('settings.profile.title')}>
              <GroupedListRow>
                <div className="flex items-center gap-4">
                  <Avatar size="lg">{user?.initials ?? ''}</Avatar>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-base font-medium">
                      {user?.fullName?.trim() || user?.email}
                    </span>
                    {user?.email ? (
                      <span className="truncate text-sm text-muted-foreground">{user.email}</span>
                    ) : null}
                  </div>
                </div>
              </GroupedListRow>

              <GroupedListRow>
                <Field>
                  <FieldLabel htmlFor="fullName">{t('settings.profile.fullName.label')}</FieldLabel>
                  <Input
                    id="fullName"
                    name="fullName"
                    type="text"
                    dir="auto"
                    autoComplete="name"
                    defaultValue={user?.fullName ?? ''}
                    aria-invalid={errors.fullName ? 'true' : 'false'}
                    aria-describedby={errors.fullName ? 'fullName-error' : undefined}
                  />
                  {errors.fullName && (
                    <FieldError id="fullName-error">{errors.fullName}</FieldError>
                  )}
                </Field>
              </GroupedListRow>

              <GroupedListRow>
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{t('settings.profile.email.label')}</span>
                  <span className="text-base text-muted-foreground">{user?.email}</span>
                </div>
              </GroupedListRow>

              <GroupedListRow>
                <Field>
                  <FieldLabel htmlFor="locale">{t('settings.profile.locale.label')}</FieldLabel>
                  <Select
                    name="locale"
                    defaultValue={user?.locale ?? 'en'}
                    items={[
                      { value: 'ar', label: t('common.languages.ar') },
                      { value: 'en', label: t('common.languages.en') },
                    ]}
                  >
                    <SelectTrigger
                      id="locale"
                      aria-invalid={errors.locale ? 'true' : 'false'}
                      aria-describedby={errors.locale ? 'locale-error' : undefined}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ar" lang="ar">
                        {t('common.languages.ar')}
                      </SelectItem>
                      <SelectItem value="en" lang="en">
                        {t('common.languages.en')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {errors.locale && <FieldError id="locale-error">{errors.locale}</FieldError>}
                </Field>
              </GroupedListRow>

              <GroupedListRow>
                <Field>
                  <FieldLabel htmlFor="timezone">{t('settings.profile.timezone.label')}</FieldLabel>
                  <Select
                    name="timezone"
                    defaultValue={user?.timezone ?? 'UTC'}
                    items={timezones.map((timezone) => ({ value: timezone, label: timezone }))}
                  >
                    <SelectTrigger
                      id="timezone"
                      aria-invalid={errors.timezone ? 'true' : 'false'}
                      aria-describedby={errors.timezone ? 'timezone-error' : undefined}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {timezones.map((timezone) => (
                        <SelectItem key={timezone} value={timezone}>
                          {timezone}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.timezone && (
                    <FieldError id="timezone-error">{errors.timezone}</FieldError>
                  )}
                </Field>
              </GroupedListRow>
            </GroupedList>

            <div className="flex justify-end">
              <Button type="submit" disabled={processing} aria-busy={processing}>
                {t('settings.profile.save')}
              </Button>
            </div>
          </div>
        )}
      </Form>

      {mailConfigured ? (
        reauthFresh ? (
          <Form route="settings.account.email.request">
            {({ errors, processing }) => (
              <div className="flex flex-col gap-6">
                <GroupedList title={t('settings.account.email.title')}>
                  <GroupedListRow>
                    <div className="flex flex-col gap-1">
                      <span className="text-sm text-muted-foreground">
                        {t('settings.account.email.hint')}
                      </span>
                    </div>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="newEmail">
                        {t('settings.account.email.newEmail.label')}
                      </FieldLabel>
                      <Input
                        id="newEmail"
                        name="newEmail"
                        type="email"
                        dir="auto"
                        autoComplete="email"
                        aria-invalid={errors.newEmail ? 'true' : 'false'}
                        aria-describedby={errors.newEmail ? 'newEmail-error' : undefined}
                      />
                      {errors.newEmail && (
                        <FieldError id="newEmail-error">{errors.newEmail}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {processing ? (
                      <>
                        <Loader2 className="animate-spin" />
                        {t('settings.account.email.submitting')}
                      </>
                    ) : (
                      t('settings.account.email.submit')
                    )}
                  </Button>
                </div>
              </div>
            )}
          </Form>
        ) : (
          <div className="flex flex-col gap-4">
            <GroupedList title={t('settings.account.email.title')}>
              <GroupedListRow>
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground">
                    {t('settings.account.email.hint')}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('settings.account.emailReauthPrompt')}
                  </span>
                </div>
              </GroupedListRow>
            </GroupedList>
            <div className="flex justify-end">
              <Button type="button" onClick={() => setReauthOpen(true)}>
                {t('settings.security.reauthButton')}
              </Button>
            </div>
          </div>
        )
      ) : null}

      <div className="flex flex-col gap-6">
        <GroupedList title={t('settings.account.telegram.title')}>
          {telegramIdentity ? (
            <GroupedListRow>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {telegramIdentity.displayName?.trim() ||
                      t('settings.account.telegram.unknownName')}
                  </span>
                  <Badge variant="success">{t('settings.account.telegram.linked')}</Badge>
                </span>
                <span className="text-sm text-muted-foreground">
                  {t('settings.account.telegram.linkedOn', {
                    date: formatDate(telegramIdentity.linkedAt, locale),
                  })}
                </span>
              </div>
            </GroupedListRow>
          ) : telegramLinkCode ? (
            <GroupedListRow>
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t('settings.account.telegram.codeLabel')}
                </span>
                <span dir="ltr" className="text-start font-mono text-2xl tracking-widest">
                  {telegramLinkCode.code}
                </span>
                <span className="text-sm text-muted-foreground">
                  {telegramBotUsername
                    ? t('settings.account.telegram.codeHintWithBot', {
                        bot: `@${telegramBotUsername}`,
                      })
                    : t('settings.account.telegram.codeHint')}
                </span>
                <span dir="ltr" className="text-start font-mono text-sm">
                  /start {telegramLinkCode.code}
                </span>
                {countdown ? (
                  <span className="text-sm text-muted-foreground">
                    {t('settings.account.telegram.expiresIn', { time: countdown })}
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t('settings.account.telegram.expired')}
                  </span>
                )}
              </div>
            </GroupedListRow>
          ) : (
            <GroupedListRow>
              <span className="text-sm text-muted-foreground">
                {t('settings.account.telegram.hint')}
              </span>
            </GroupedListRow>
          )}
        </GroupedList>

        <div className="flex flex-wrap justify-end gap-2">
          {telegramIdentity ? (
            <Button type="button" variant="destructive" onClick={() => setUnlinkOpen(true)}>
              {t('settings.account.telegram.unlink')}
            </Button>
          ) : telegramLinkCode ? (
            countdown ? (
              <>
                {telegramBotUsername ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      window.open(
                        `https://t.me/${telegramBotUsername}?start=${telegramLinkCode.code}`,
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                  >
                    {t('settings.account.telegram.openBot')}
                  </Button>
                ) : null}
                <Button type="button" variant="secondary" onClick={() => router.reload()}>
                  {t('settings.account.telegram.refresh')}
                </Button>
              </>
            ) : (
              <Form route="settings.channels.telegram.linkCode">
                {({ processing }) => (
                  <Button type="submit" disabled={processing}>
                    {processing
                      ? t('settings.account.telegram.linking')
                      : t('settings.account.telegram.regenerate')}
                  </Button>
                )}
              </Form>
            )
          ) : (
            <Form route="settings.channels.telegram.linkCode">
              {({ processing }) => (
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {processing ? (
                    <>
                      <Loader2 className="animate-spin" />
                      {t('settings.account.telegram.linking')}
                    </>
                  ) : (
                    t('settings.account.telegram.link')
                  )}
                </Button>
              )}
            </Form>
          )}
        </div>
      </div>

      {paused ? (
        <Form route="settings.account.resume">
          {({ processing }) => (
            <div className="flex flex-col gap-6">
              <GroupedList title={t('settings.account.lifecycle.assistant.title')}>
                <GroupedListRow>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {t('settings.account.lifecycle.assistant.title')}
                      </span>
                      <Badge variant="warning">
                        {t('settings.account.lifecycle.assistant.paused')}
                      </Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {pausedUntil
                        ? t('settings.account.lifecycle.assistant.pausedUntil', {
                            date: formatDate(pausedUntil, locale),
                          })
                        : t('settings.account.lifecycle.assistant.pausedIndefinitely')}
                    </span>
                  </div>
                </GroupedListRow>
              </GroupedList>

              <div className="flex justify-end">
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {processing
                    ? t('settings.account.lifecycle.assistant.resuming')
                    : t('settings.account.lifecycle.assistant.resume')}
                </Button>
              </div>
            </div>
          )}
        </Form>
      ) : (
        <Form route="settings.account.pause">
          {({ errors, processing }) => (
            <div className="flex flex-col gap-6">
              <GroupedList title={t('settings.account.lifecycle.assistant.title')}>
                <GroupedListRow>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {t('settings.account.lifecycle.assistant.title')}
                      </span>
                      <Badge variant="success">
                        {t('settings.account.lifecycle.assistant.active')}
                      </Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t('settings.account.lifecycle.assistant.hint')}
                    </span>
                  </div>
                </GroupedListRow>

                <GroupedListRow>
                  <Field>
                    <FieldLabel htmlFor="pauseDuration">
                      {t('settings.account.lifecycle.assistant.duration.label')}
                    </FieldLabel>
                    <Select
                      name="duration"
                      defaultValue="24h"
                      items={[
                        {
                          value: '1h',
                          label: t('settings.account.lifecycle.assistant.duration.1h'),
                        },
                        {
                          value: '24h',
                          label: t('settings.account.lifecycle.assistant.duration.24h'),
                        },
                        {
                          value: '7d',
                          label: t('settings.account.lifecycle.assistant.duration.7d'),
                        },
                        {
                          value: 'indefinite',
                          label: t('settings.account.lifecycle.assistant.duration.indefinite'),
                        },
                      ]}
                    >
                      <SelectTrigger
                        id="pauseDuration"
                        aria-invalid={errors.duration ? 'true' : 'false'}
                        aria-describedby={errors.duration ? 'pauseDuration-error' : undefined}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1h">
                          {t('settings.account.lifecycle.assistant.duration.1h')}
                        </SelectItem>
                        <SelectItem value="24h">
                          {t('settings.account.lifecycle.assistant.duration.24h')}
                        </SelectItem>
                        <SelectItem value="7d">
                          {t('settings.account.lifecycle.assistant.duration.7d')}
                        </SelectItem>
                        <SelectItem value="indefinite">
                          {t('settings.account.lifecycle.assistant.duration.indefinite')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    {errors.duration && (
                      <FieldError id="pauseDuration-error">{errors.duration}</FieldError>
                    )}
                  </Field>
                </GroupedListRow>
              </GroupedList>

              <div className="flex justify-end">
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {processing
                    ? t('settings.account.lifecycle.assistant.pausing')
                    : t('settings.account.lifecycle.assistant.pause')}
                </Button>
              </div>
            </div>
          )}
        </Form>
      )}

      <div className="flex flex-col gap-6">
        <GroupedList title={t('settings.account.lifecycle.close.title')}>
          <GroupedListRow>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-medium">{t('settings.account.lifecycle.close.title')}</span>
              <span className="text-sm text-muted-foreground">
                {t('settings.account.lifecycle.close.hint')}
              </span>
            </div>
          </GroupedListRow>
        </GroupedList>

        <div className="flex justify-end">
          <Button type="button" variant="destructive" onClick={requestClose}>
            {t('settings.account.lifecycle.close.action')}
          </Button>
        </div>
      </div>

      <AlertDialog open={closeOpen} onOpenChange={setCloseOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('settings.account.lifecycle.close.confirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.account.lifecycle.close.confirmBody', { days: closureGraceDays })}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Form route="settings.account.close">
            {({ processing }) => (
              <AlertDialogFooter>
                <AlertDialogCancel disabled={processing}>
                  {t('settings.account.lifecycle.close.cancel')}
                </AlertDialogCancel>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={processing}
                  aria-busy={processing}
                >
                  {t('settings.account.lifecycle.close.confirm')}
                </Button>
              </AlertDialogFooter>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={unlinkOpen} onOpenChange={setUnlinkOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.account.telegram.unlinkTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.account.telegram.unlinkBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {telegramIdentity ? (
            <Form
              route="settings.channels.telegram.destroy"
              routeParams={{ id: telegramIdentity.id }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.account.telegram.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {t('settings.account.telegram.unlinkConfirm')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <ReauthDialog open={reauthOpen} onOpenChange={setReauthOpen} hasPasskeys={hasPasskeys} />
    </>
  )
}
