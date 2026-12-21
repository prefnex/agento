import { useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import { Bell, Clock, MoreHorizontal, Plus } from 'lucide-react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import Segmented from '~/components/common/segmented'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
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

type Reminder = Data.Schedule.Reminder
type Mode = 'oneShot' | 'recurring'
type Preset = 'daily' | 'weekly' | 'monthlyOrdinal' | 'custom'

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
const ORDINALS = ['1', '2', '3', '4', '-1'] as const

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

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

function splitDateTime(iso: string | null, locale: string): { time: string; date: string } | null {
  if (!iso) return null
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  return {
    time: formatDate(iso, locale, { hour: '2-digit', minute: '2-digit' }),
    date: formatDate(iso, locale, { day: 'numeric', month: 'short' }),
  }
}

/**
 * Calm, editorial Reminders list and create/edit flow (shared between
 * `/tasks?tab=reminders` and `/schedule` so nothing is duplicated).
 * Follows T106 surface hierarchy and T103 RTL/LTR logical spacing.
 */
export default function RemindersSection({
  reminders,
  embedded = false,
}: {
  reminders: Reminder[]
  embedded?: boolean
}) {
  const { t, locale } = useTranslation()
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

  const recurrenceText =
    preset === 'custom' ? customText : buildRule(preset, weekday, ordinal, time)
  const showRecipient = editing ? editing.kind === 'third_party' : kind === 'third_party'

  const activeReminders = reminders.filter((r) => r.status === 'active')
  const archivedReminders = reminders.filter((r) => r.status !== 'active')

  const statusLabel = (status: string) => {
    const key = `schedule.status.${status}`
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

  const renderRow = (reminder: Reminder) => {
    const when = splitDateTime(reminder.effectiveFireAt, locale)
    const isArchived = reminder.status !== 'active'

    const content = (
      <div className={`flex w-full items-center gap-4 ${isArchived ? 'opacity-65' : ''}`}>
          {/* Tabular time column */}
          <div className="flex w-20 shrink-0 flex-col items-start">
            {when ? (
              <>
                <span className="text-foreground text-base leading-tight font-semibold tabular-nums">
                  {when.time}
                </span>
                <span className="text-muted-foreground text-[11px] tabular-nums">{when.date}</span>
              </>
            ) : (
              <span className="bg-muted text-muted-foreground flex size-9 items-center justify-center rounded-lg">
                <Clock className="size-4" aria-hidden="true" />
              </span>
            )}
          </div>

          <div aria-hidden="true" className="bg-border h-8 w-px shrink-0" />

          {/* Body + quiet meta */}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span dir="auto" className="text-foreground text-sm font-medium break-words">
              {reminder.body}
            </span>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span>{reminder.recurrenceLabel}</span>
              <span aria-hidden="true">·</span>
              {reminder.kind === 'third_party' &&
              reminder.recipientChannel &&
              reminder.recipientExternalId ? (
                <span dir="auto">
                  {reminder.recipientChannel}: {reminder.recipientExternalId}
                </span>
              ) : (
                <span>{channelLabel(reminder.channel)}</span>
              )}
              {reminder.kind === 'third_party' ? (
                <Badge variant="neutral">{t('schedule.kind.third_party')}</Badge>
              ) : null}
              {isArchived ? <Badge variant="neutral">{statusLabel(reminder.status)}</Badge> : null}
              {reminder.snoozedUntil ? (
                <span className="text-brand">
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
            </div>
          </div>

          {/* Actions */}
          {!isArchived ? (
            <div className="flex shrink-0 items-center gap-1">
              {reminder.kind !== 'third_party' ? (
                <>
                  <Form
                    route="schedule.reminders.snooze"
                    routeParams={{ id: reminder.id }}
                    method="post"
                    options={{ preserveScroll: true }}
                  >
                    <input type="hidden" name="minutes" value={60} />
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-foreground h-8 px-2.5 text-xs"
                    >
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
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-foreground hidden h-8 px-2.5 text-xs sm:inline-flex"
                    >
                      {t('schedule.actions.snooze1d')}
                    </Button>
                  </Form>
                </>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t('schedule.actions.menu')}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-8 items-center justify-center rounded-pill transition-colors"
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
                        className="text-destructive w-full justify-start px-0"
                      >
                        {t('schedule.actions.cancel')}
                      </Button>
                    </Form>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </div>
    )

    if (embedded) {
      return (
        <div key={reminder.id} className="px-6 py-3.5 transition-colors hover:bg-muted/40">
          {content}
        </div>
      )
    }

    return <GroupedListRow key={reminder.id}>{content}</GroupedListRow>
  }

  return (
    <div className={embedded ? 'flex flex-col' : 'flex flex-col gap-5'}>
      {/* Section header */}
      <div
        className={
          embedded
            ? 'flex items-center justify-between gap-3 px-6 py-4'
            : 'flex flex-wrap items-center justify-between gap-3'
        }
      >
        <div className="flex items-center gap-2">
          <h2 className="text-foreground text-sm font-semibold">
            {t('schedule.tabs.reminders')}
          </h2>
          {activeReminders.length > 0 ? (
            <span className="text-muted-foreground text-xs tabular-nums">
              {activeReminders.length}
            </span>
          ) : null}
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={openCreate}>
          <Plus aria-hidden="true" className="size-3.5" />
          {t('schedule.new')}
        </Button>
      </div>

      {reminders.length === 0 ? (
        embedded ? (
          <div className="flex items-center gap-3.5 px-6 pb-6 pt-1">
            <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
              <Bell className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-sm">{t('schedule.empty')}</p>
            </div>
          </div>
        ) : (
          <Card className="flex-row flex-wrap items-center gap-4">
            <div className="bg-muted text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-lg">
              <Bell className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t('schedule.title')}</p>
              <p className="text-muted-foreground text-xs">{t('schedule.empty')}</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={openCreate}>
              <Plus aria-hidden="true" className="size-4" />
              {t('schedule.new')}
            </Button>
          </Card>
        )
      ) : embedded ? (
        <div className="divide-y divide-border/50">
          {activeReminders.map(renderRow)}
          {archivedReminders.length > 0 ? (
            <div className="pt-2">
              <p className="text-muted-foreground px-6 py-2 text-xs font-medium">
                {t('tasks.tabs.done')}
              </p>
              <div className="divide-y divide-border/50">{archivedReminders.map(renderRow)}</div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {activeReminders.length > 0 ? (
            <GroupedList>{activeReminders.map(renderRow)}</GroupedList>
          ) : (
            <p className="text-muted-foreground text-sm">{t('schedule.empty')}</p>
          )}

          {archivedReminders.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-muted-foreground text-xs font-medium">{t('tasks.tabs.done')}</h3>
              <GroupedList>{archivedReminders.map(renderRow)}</GroupedList>
            </div>
          ) : null}
        </div>
      )}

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
                    <p className="text-muted-foreground text-xs">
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
                <div className="flex items-center gap-2 pt-1">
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
    </div>
  )
}
