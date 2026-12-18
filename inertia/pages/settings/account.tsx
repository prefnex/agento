import { useState } from 'react'
import { Head, usePage } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Loader2 } from 'lucide-react'
import AppLayout from '~/layouts/app'
import SettingsShell from '~/components/common/settings_shell'
import ReauthDialog from '~/components/auth/reauth_dialog'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Avatar } from '~/components/ui/avatar'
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
import type { Data } from '@generated/data'

export default function AccountSettings({
  timezones,
  reauthFresh = false,
  mailConfigured = false,
  hasPasskeys = false,
}: Data.Settings.AccountSettings) {
  const { t } = useTranslation()
  const page = usePage()
  const user = page.props.user
  const [reauthOpen, setReauthOpen] = useState(false)

  return (
    <>
      <Head title={t('settings.title')} />

      <SettingsShell>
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
                    <FieldLabel htmlFor="fullName">
                      {t('settings.profile.fullName.label')}
                    </FieldLabel>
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
                    <FieldLabel htmlFor="timezone">
                      {t('settings.profile.timezone.label')}
                    </FieldLabel>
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

        <ReauthDialog open={reauthOpen} onOpenChange={setReauthOpen} hasPasskeys={hasPasskeys} />
      </SettingsShell>
    </>
  )
}

AccountSettings.layout = [AppLayout]
