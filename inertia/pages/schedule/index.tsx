import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Bell, MoreHorizontal, Plus } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import Segmented from '~/components/common/segmented'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Switch } from '~/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown_menu'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Reminder = Data.Schedule.Reminder

type Monitor = Data.Schedule.Monitor

type Digest = {
  enabled: boolean
  monitorId: string | null
  time: string
  sections: string[]
  knownSections: string[]
}

type PageProps = InertiaProps<{
  reminders: Reminder[]
  monitors: Monitor[]
  digest: Digest
}>

type Mode = 'oneShot' | 'recurring'
type Preset = 'daily' | 'weekly' | 'monthlyOrdinal' | 'custom'
type Tab = 'reminders' | 'monitors' | 'summaries'

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
const ORDINALS = ['1', '2', '3', '4', '-1'] as const
const DIGEST_SECTION_KEYS = ['reminders', 'tasks', 'commitments', 'approvals'] as const

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** ISO instant -> `datetime-local` value in the browser's local zone. */
function toLocalInputValue(iso: string | null): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
    tomorrow.setMinutes(0, 0, 0)
    return `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function buildRule(
  preset: Exclude<Preset, 'custom'>,
  weekday: string,
  ordinal: string,
  time: string
): string {
  const [hour = '9', minute = '0'] = time.split(':')
  const byTime = `BYHOUR=${Number(hour)};BYMINUTE=${Number(minute)}`
  if (preset === 'daily') {
    return `RRULE:FREQ=DAILY;${byTime}`
  }
  if (preset === 'weekly') {
    return `RRULE:FREQ=WEEKLY;BYDAY=${weekday};${byTime}`
  }
  return `RRULE:FREQ=MONTHLY;BYDAY=${ordinal}${weekday};${byTime}`
}

export default function Schedule({ reminders, monitors, digest }: PageProps) {
  const { t, locale } = useTranslation()
  const [tab, setTab] = useState<Tab>('reminders')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Reminder | null>(null)
  const [kind, setKind] = useState<'self' | 'third_party'>('self')
  const [mode, setMode] = useState<Mode>('oneShot')
  const [preset, setPreset] = useState<Preset>('daily')
  const [weekday, setWeekday] = useState<string>('TH')
  const [ordinal, setOrdinal] = useState<string>('1')
  const [time, setTime] = useState('09:00')
  const [fireAt, setFireAt] = useState(() => toLocalInputValue(null))
  const [customText, setCustomText] = useState('RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0')
  const [digestEnabled, setDigestEnabled] = useState(digest.enabled)
  const [digestTime, setDigestTime] = useState(digest.time)
  const [digestSections, setDigestSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(DIGEST_SECTION_KEYS.map((key) => [key, digest.sections.includes(key)]))
  )

  // Presets derive the RRULE text; custom edits it freely.
  const recurrenceText =
    preset === 'custom' ? customText : buildRule(preset, weekday, ordinal, time)

  // Recipient fields show for a new third-party message or when
  // editing one (the kind itself is immutable after creation).
  const showRecipient = editing ? editing.kind === 'third_party' : kind === 'third_party'

  const statusLabel = (status: string) => {
    const key = `schedule.status.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  const monitorStatusLabel = (status: string) => {
    const key = `schedule.monitor.status.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  const channelLabel = (channel: string) => {
    const key = `schedule.channel.${channel}`
    const label = t(key)
    return label === key ? channel : label
  }

  const openCreate = () => {
    setEditing(null)
    setKind('self')
    setMode('oneShot')
    setPreset('daily')
    setFireAt(toLocalInputValue(null))
    setCustomText(buildRule('daily', weekday, ordinal, time))
    setDialogOpen(true)
  }

  const openEdit = (reminder: Reminder) => {
    setEditing(reminder)
    setKind(reminder.kind === 'third_party' ? 'third_party' : 'self')
    if (reminder.recurrence) {
      setMode('recurring')
      setPreset('custom')
      setCustomText(reminder.recurrence)
    } else {
      setMode('oneShot')
      setFireAt(toLocalInputValue(reminder.nextFireAt))
    }
    setDialogOpen(true)
  }

  return (
    <AppLayout>
      <Head title={t('schedule.title')} />
      <PageHeader title={t('schedule.title')} />
      <p className="text-sm text-muted-foreground">{t('schedule.subtitle')}</p>
      <Segmented
        ariaLabel={t('schedule.title')}
        value={tab}
        onChange={(value) => setTab(value as Tab)}
        options={[
          { value: 'reminders', label: t('schedule.tabs.reminders') },
          { value: 'monitors', label: t('schedule.tabs.monitors') },
          { value: 'summaries', label: t('schedule.tabs.summaries') },
        ]}
      />

      {tab === 'reminders' ? (
        <>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t('schedule.title')}
            </h2>
            <Button type="button" size="sm" onClick={openCreate}>
              <Plus aria-hidden="true" className="size-4" />
              {t('schedule.new')}
            </Button>
          </div>

          {reminders.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('schedule.empty')}</p>
          ) : (
            <GroupedList>
              {reminders.map((reminder) => (
                <GroupedListRow key={reminder.id}>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Bell aria-hidden="true" className="size-4 shrink-0" />
                      {reminder.effectiveFireAt ? (
                        <span className="text-lg font-medium tabular-nums">
                          {formatDate(reminder.effectiveFireAt, locale, {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      ) : null}
                      <Badge variant="neutral">{statusLabel(reminder.status)}</Badge>
                      {reminder.kind === 'third_party' ? (
                        <Badge variant="neutral">{t('schedule.kind.third_party')}</Badge>
                      ) : null}
                    </span>
                    <span dir="auto" className="break-words">
                      {reminder.body}
                    </span>
                    <span className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      <span>{reminder.recurrenceLabel}</span>
                      {reminder.kind === 'third_party' &&
                      reminder.recipientChannel &&
                      reminder.recipientExternalId ? (
                        <span dir="auto">
                          {reminder.recipientChannel}:{reminder.recipientExternalId}
                        </span>
                      ) : (
                        <span>{channelLabel(reminder.channel)}</span>
                      )}
                      {reminder.snoozedUntil ? (
                        <span>
                          {t('schedule.snoozedUntil', {
                            time: formatDate(reminder.snoozedUntil, locale, {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            }),
                          })}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  {reminder.status !== 'cancelled' ? (
                    <span className="flex shrink-0 items-center gap-1">
                      {reminder.kind !== 'third_party' ? (
                        <>
                          <Form
                            route="schedule.reminders.snooze"
                            routeParams={{ id: reminder.id }}
                            method="post"
                            options={{ preserveScroll: true }}
                          >
                            <input type="hidden" name="minutes" value={60} />
                            <Button type="submit" variant="ghost" size="sm">
                              {t('schedule.actions.snooze1h')}
                            </Button>
                          </Form>
                          <Form
                            route="schedule.reminders.snooze"
                            routeParams={{ id: reminder.id }}
                            method="post"
                            options={{ preserveScroll: true }}
                          >
                            <input type="hidden" name="minutes" value={1440} />
                            <Button type="submit" variant="ghost" size="sm">
                              {t('schedule.actions.snooze1d')}
                            </Button>
                          </Form>
                        </>
                      ) : null}
                      {reminder.status === 'active' ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            aria-label={t('schedule.actions.menu')}
                            className="inline-flex size-8 items-center justify-center rounded-md hover:bg-accent"
                          >
                            <MoreHorizontal aria-hidden="true" className="size-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem>
                              <button
                                type="button"
                                className="w-full text-start"
                                onClick={() => openEdit(reminder)}
                              >
                                {t('schedule.actions.edit')}
                              </button>
                            </DropdownMenuItem>
                            <DropdownMenuItem>
                              <Form
                                route="schedule.reminders.cancel"
                                routeParams={{ id: reminder.id }}
                                method="post"
                                options={{ preserveScroll: true }}
                              >
                                <Button
                                  type="submit"
                                  variant="ghost"
                                  size="sm"
                                  className="w-full justify-start"
                                >
                                  {t('schedule.actions.cancel')}
                                </Button>
                              </Form>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </span>
                  ) : null}
                </GroupedListRow>
              ))}
            </GroupedList>
          )}
        </>
      ) : null}

      {tab === 'monitors' ? (
        monitors.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('schedule.monitor.empty')}</p>
        ) : (
          <GroupedList>
            {monitors.map((monitor) => (
              <GroupedListRow key={monitor.id}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <Bell aria-hidden="true" className="size-4 shrink-0" />
                    <span dir="auto" className="font-medium break-words">
                      {monitor.label}
                    </span>
                    <Badge variant="neutral">{monitorStatusLabel(monitor.status)}</Badge>
                  </span>
                  <span dir="auto" className="text-sm text-muted-foreground break-words">
                    {monitor.conditionSummary}
                  </span>
                  <span className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                    {monitor.lastStateText ? (
                      <span>
                        {t('schedule.monitor.lastValue')}:{' '}
                        <span dir="auto">{monitor.lastStateText}</span>
                      </span>
                    ) : null}
                    {monitor.endsAt ? (
                      <span>
                        {t('schedule.monitor.endsAt', {
                          date: formatDate(monitor.endsAt, locale, {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          }),
                        })}
                      </span>
                    ) : null}
                    <span>
                      {t('schedule.monitor.everyMinutes', {
                        minutes: String(monitor.checkEveryMinutes),
                      })}
                    </span>
                    {monitor.hasAction && monitor.actionSummary ? (
                      <span>
                        {t('schedule.monitor.actionLabel')}:{' '}
                        <span dir="auto">{monitor.actionSummary}</span>
                      </span>
                    ) : null}
                  </span>
                </div>
                {monitor.status !== 'stopped' ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <Form
                      route="schedule.monitors.extend"
                      routeParams={{ id: monitor.id }}
                      method="post"
                      options={{ preserveScroll: true }}
                    >
                      <Button type="submit" variant="ghost" size="sm">
                        {t('schedule.monitor.extend')}
                      </Button>
                    </Form>
                    <Form
                      route="schedule.monitors.stop"
                      routeParams={{ id: monitor.id }}
                      method="post"
                      options={{ preserveScroll: true }}
                    >
                      <Button type="submit" variant="ghost" size="sm">
                        {t('schedule.monitor.stop')}
                      </Button>
                    </Form>
                  </span>
                ) : null}
              </GroupedListRow>
            ))}
          </GroupedList>
        )
      ) : null}

      {tab === 'summaries' ? (
        <Form route="schedule.digest.save" method="post" options={{ preserveScroll: true }}>
          {({ processing }) => (
            <div className="flex flex-col gap-4">
              <GroupedList>
                <GroupedListRow>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium">{t('schedule.monitor.summaries.title')}</span>
                    <span className="text-sm text-muted-foreground">
                      {t('schedule.monitor.summaries.hint')}
                    </span>
                  </span>
                  <input type="hidden" name="enabled" value={digestEnabled ? 'true' : 'false'} />
                  <Switch
                    checked={digestEnabled}
                    aria-label={t('schedule.monitor.summaries.title')}
                    onCheckedChange={(checked) => setDigestEnabled(checked)}
                  />
                </GroupedListRow>
              </GroupedList>
              <Field>
                <FieldLabel>{t('schedule.monitor.summaries.time')}</FieldLabel>
                <Input
                  name="time"
                  type="time"
                  value={digestTime}
                  onChange={(event) => setDigestTime(event.target.value)}
                />
              </Field>
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t('schedule.monitor.summaries.sections')}
                </span>
                {/* Sentinel keeps an all-unchecked submit at zero sections. */}
                <input type="hidden" name="sections" value="__none__" />
                {DIGEST_SECTION_KEYS.map((key) => (
                  <label key={key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      name="sections"
                      value={key}
                      checked={digestSections[key] ?? false}
                      onCheckedChange={(checked) =>
                        setDigestSections((current) => ({ ...current, [key]: checked === true }))
                      }
                    />
                    {t(`schedule.monitor.digest.sections.${key}`)}
                  </label>
                ))}
              </div>
              <div>
                <Button type="submit" disabled={processing}>
                  {t('schedule.monitor.summaries.save')}
                </Button>
              </div>
            </div>
          )}
        </Form>
      ) : null}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? t('schedule.dialog.editTitle') : t('schedule.dialog.createTitle')}
            </DialogTitle>
            <DialogDescription>{t('schedule.dialog.description')}</DialogDescription>
          </DialogHeader>
          <Form
            route={editing ? 'schedule.reminders.update' : 'schedule.reminders.store'}
            routeParams={editing ? { id: editing.id } : undefined}
            method={editing ? 'patch' : 'post'}
            options={{ preserveScroll: true }}
            onSuccess={() => setDialogOpen(false)}
          >
            {({ processing }) => (
              <div className="flex flex-col gap-3">
                <Field>
                  <FieldLabel>{t('schedule.fields.body')}</FieldLabel>
                  <Input
                    name="body"
                    required
                    maxLength={1000}
                    placeholder={t('schedule.fields.bodyPlaceholder')}
                    defaultValue={editing?.body ?? ''}
                    autoFocus
                  />
                </Field>
                {!editing ? (
                  <Field>
                    <FieldLabel>{t('schedule.fields.kind')}</FieldLabel>
                    <input type="hidden" name="kind" value={kind} />
                    <Segmented
                      ariaLabel={t('schedule.fields.kind')}
                      value={kind}
                      onChange={(value) => setKind(value as 'self' | 'third_party')}
                      options={[
                        { value: 'self', label: t('schedule.kind.self') },
                        { value: 'third_party', label: t('schedule.kind.third_party') },
                      ]}
                    />
                  </Field>
                ) : null}
                {showRecipient ? (
                  <>
                    <Field>
                      <FieldLabel>{t('schedule.fields.recipientChannel')}</FieldLabel>
                      <Input
                        name="recipientChannel"
                        required
                        dir="ltr"
                        maxLength={50}
                        placeholder={t('schedule.fields.recipientChannelPlaceholder')}
                        defaultValue={editing?.recipientChannel ?? 'telegram'}
                      />
                    </Field>
                    <Field>
                      <FieldLabel>{t('schedule.fields.recipientExternalId')}</FieldLabel>
                      <Input
                        name="recipientExternalId"
                        required
                        dir="auto"
                        maxLength={200}
                        placeholder={t('schedule.fields.recipientExternalIdPlaceholder')}
                        defaultValue={editing?.recipientExternalId ?? ''}
                      />
                    </Field>
                    <p className="text-xs text-muted-foreground">
                      {t('schedule.thirdParty.approvalNote')}
                    </p>
                  </>
                ) : null}
                <Segmented
                  ariaLabel={t('schedule.title')}
                  value={mode}
                  onChange={(value) => setMode(value as Mode)}
                  options={[
                    { value: 'oneShot', label: t('schedule.fields.modeOneShot') },
                    { value: 'recurring', label: t('schedule.fields.modeRecurring') },
                  ]}
                />
                {mode === 'oneShot' ? (
                  <Field>
                    <FieldLabel>{t('schedule.fields.fireAt')}</FieldLabel>
                    <Input
                      name="fireAt"
                      type="datetime-local"
                      required
                      value={fireAt}
                      onChange={(event) => setFireAt(event.target.value)}
                    />
                  </Field>
                ) : (
                  <>
                    <Field>
                      <FieldLabel>{t('schedule.presets.label')}</FieldLabel>
                      <Segmented
                        ariaLabel={t('schedule.presets.label')}
                        value={preset}
                        onChange={(value) => setPreset(value as Preset)}
                        options={[
                          { value: 'daily', label: t('schedule.presets.daily') },
                          { value: 'weekly', label: t('schedule.presets.weekly') },
                          {
                            value: 'monthlyOrdinal',
                            label: t('schedule.presets.monthlyOrdinal', {
                              ordinal: t(`schedule.ordinal.${ordinal}`),
                              weekday: t(`schedule.weekday.${weekday.toLowerCase()}`),
                            }),
                          },
                          { value: 'custom', label: t('schedule.presets.custom') },
                        ]}
                      />
                    </Field>
                    {preset === 'weekly' || preset === 'monthlyOrdinal' ? (
                      <Field>
                        <FieldLabel>{t('schedule.fields.weekday')}</FieldLabel>
                        <div className="flex flex-wrap gap-1">
                          {WEEKDAYS.map((day) => (
                            <Button
                              key={day}
                              type="button"
                              size="sm"
                              variant={weekday === day ? 'secondary' : 'ghost'}
                              onClick={() => setWeekday(day)}
                            >
                              {t(`schedule.weekday.${day.toLowerCase()}`)}
                            </Button>
                          ))}
                        </div>
                      </Field>
                    ) : null}
                    {preset === 'monthlyOrdinal' ? (
                      <Field>
                        <FieldLabel>{t('schedule.presets.label')}</FieldLabel>
                        <div className="flex flex-wrap gap-1">
                          {ORDINALS.map((value) => (
                            <Button
                              key={value}
                              type="button"
                              size="sm"
                              variant={ordinal === value ? 'secondary' : 'ghost'}
                              onClick={() => setOrdinal(value)}
                            >
                              {t(`schedule.ordinal.${value}`)}
                            </Button>
                          ))}
                        </div>
                      </Field>
                    ) : null}
                    {preset !== 'custom' ? (
                      <Field>
                        <FieldLabel>{t('schedule.fields.time')}</FieldLabel>
                        <Input
                          type="time"
                          value={time}
                          onChange={(event) => setTime(event.target.value)}
                        />
                      </Field>
                    ) : null}
                    <Field>
                      <FieldLabel>{t('schedule.fields.recurrence')}</FieldLabel>
                      <Input
                        name="recurrence"
                        required
                        dir="ltr"
                        value={recurrenceText}
                        onChange={(event) => setCustomText(event.target.value)}
                      />
                    </Field>
                  </>
                )}
                <div className="flex items-center gap-2">
                  <Button type="submit" disabled={processing}>
                    {editing ? t('schedule.actions.save') : t('schedule.actions.create')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
                    {t('schedule.actions.cancel')}
                  </Button>
                </div>
              </div>
            )}
          </Form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  )
}
