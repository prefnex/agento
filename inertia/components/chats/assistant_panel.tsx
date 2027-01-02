import { useState } from 'react'
import { Link } from '@adonisjs/inertia/react'
import {
  Bell,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Fingerprint,
  KeyRound,
  LogOut,
  Palette,
  Pencil,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'
import AssistantHero from '~/components/assistant/assistant_hero'
import AssistantMind, { MindHead } from '~/components/assistant/assistant_mind'
import type {
  ChatSidebarActivity,
  ChatSidebarDocument,
  ChatSidebarMemory,
  ChatSidebarReminder,
} from '~/components/chats/sidebar_types'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'

const SIDE_TABS = [
  {
    id: 0,
    labelAr: 'المهام المجدولة',
    labelEn: 'Scheduled',
    Icon: CalendarClock,
  },
  {
    id: 1,
    labelAr: 'الموافقات',
    labelEn: 'Approvals',
    Icon: ShieldCheck,
  },
  {
    id: 2,
    labelAr: 'هوية المساعد',
    labelEn: 'Assistant',
    Icon: Fingerprint,
  },
] as const

const ACTIVITY_LABELS: Record<string, { ar: string; en: string }> = {
  'account.registered': { ar: 'تم إنشاء الحساب', en: 'Account created' },
  'account.signed_in': { ar: 'تسجيل دخول جديد', en: 'Signed in' },
  'account.password_reset': { ar: 'تم تغيير كلمة المرور', en: 'Password changed' },
  'account.password_changed': { ar: 'تم تغيير كلمة المرور', en: 'Password changed' },
  'account.appearance_updated': { ar: 'تم تحديث المظهر', en: 'Appearance updated' },
  'account.other_devices_revoked': {
    ar: 'تم تسجيل الخروج من الأجهزة الأخرى',
    en: 'Other devices signed out',
  },
  'account.screen_control_enabled': {
    ar: 'تم تفعيل التحكم في الشاشة',
    en: 'Screen control turned on',
  },
  'account.screen_control_disabled': {
    ar: 'تم إيقاف التحكم في الشاشة',
    en: 'Screen control turned off',
  },
  'screen_control.started': { ar: 'بدأ التحكم في الشاشة', en: 'Screen control started' },
  'screen_control.ended': { ar: 'انتهى التحكم في الشاشة', en: 'Screen control ended' },
  'account.computer_work_enabled': {
    ar: 'تم تفعيل العمل بالملفات والأوامر',
    en: 'Files and commands turned on',
  },
  'account.computer_work_disabled': {
    ar: 'تم إيقاف العمل بالملفات والأوامر',
    en: 'Files and commands turned off',
  },
  'computer_work.started': { ar: 'بدأ العمل على الجهاز', en: 'Work on the computer started' },
  'computer_work.ended': { ar: 'انتهى العمل على الجهاز', en: 'Work on the computer ended' },
  'settings.security_updated': { ar: 'تم تحديث إعدادات الأمان', en: 'Security settings updated' },
  'settings.account_updated': { ar: 'تم تحديث بيانات الحساب', en: 'Account details updated' },
  'settings.assistant_updated': { ar: 'تم تحديث إعدادات المساعد', en: 'Assistant updated' },
}

function formatActivityAction(action: string, isAr: boolean): string {
  const known = ACTIVITY_LABELS[action]
  if (known) return isAr ? known.ar : known.en
  return action.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function activityIcon(action: string) {
  if (action.includes('registered') || action.includes('signed_in')) return UserCheck
  if (action.includes('password')) return KeyRound
  if (action.includes('devices_revoked')) return LogOut
  if (action.includes('security')) return ShieldCheck
  if (action.includes('appearance')) return Palette
  if (action.includes('assistant')) return Sparkles
  if (action.includes('reminder') || action.includes('schedule')) return Send
  return Check
}

function dayBucketLabel(iso: string | null, locale: string, isAr: boolean): string {
  if (!iso) return isAr ? 'أحدث النشاط' : 'Recent activity'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return isAr ? 'أحدث النشاط' : 'Recent activity'
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const itemStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diffDays = Math.round((todayStart - itemStart) / 86_400_000)
  if (diffDays === 0) return isAr ? 'اليوم' : 'Today'
  if (diffDays === 1) return isAr ? 'أمس' : 'Yesterday'
  return formatDate(iso, locale, { day: 'numeric', month: 'short' })
}

function reminderIcon(recurrence: string | null) {
  if (!recurrence || recurrence === 'once') return Bell
  if (recurrence === 'daily') return FileText
  return Clock
}

function formatRecurrence(recurrence: string | null, isAr: boolean): string {
  switch (recurrence) {
    case 'hourly':
      return isAr ? 'كل ساعة' : 'Hourly'
    case 'daily':
      return isAr ? 'يومياً' : 'Daily'
    case 'weekly':
      return isAr ? 'أسبوعياً' : 'Weekly'
    case 'monthly':
      return isAr ? 'شهرياً' : 'Monthly'
    case 'once':
    case null:
    default:
      return isAr ? 'مرة واحدة' : 'Once'
  }
}

/** The assistant beside the chat: what is scheduled, what waits for the user, and who he is. */
export default function AssistantPanel({
  name,
  avatarPreset,
  status,
  draftText,
  documents,
  memory,
  approvalsCount,
  reminders,
  activity,
  onMeet,
  onClose,
}: {
  name: string
  avatarPreset: string | null
  status: AssistantStatusState
  draftText: string | null
  documents: ChatSidebarDocument[]
  memory?: ChatSidebarMemory
  approvalsCount: number
  reminders: readonly ChatSidebarReminder[]
  activity: readonly ChatSidebarActivity[]
  /** Opens the welcome again (ACC-47). */
  onMeet?: () => void
  onClose: () => void
}) {
  const { locale } = useTranslation()
  const isAr = locale === 'ar'
  const [sideTab, setSideTab] = useState<0 | 1 | 2>(0)
  return (
    <aside
      aria-label={name}
      className="glass-regular border-border/70 hidden h-full w-[344px] shrink-0 flex-col rounded-none border-y-0 border-e-0 border-s lg:flex"
    >
      {/* Minimal header */}
      <div className="flex items-center justify-end px-4 pt-3">
        <button
          type="button"
          aria-label={isAr ? 'إغلاق اللوحة' : 'Close panel'}
          onClick={onClose}
          className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-8 items-center justify-center rounded-lg transition-colors"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* Identity hero */}
      {avatarPreset !== null && sideTab === 2 ? (
        <MindHead name={name} avatarPreset={avatarPreset} onMeet={onMeet} />
      ) : avatarPreset !== null ? (
        <AssistantHero
          name={name}
          avatarPreset={avatarPreset}
          status={status}
          approvalWaiting={approvalsCount > 0}
          draftText={draftText}
          action={
            <Link
              route="settings.assistant.show"
              aria-label={isAr ? 'تعديل المساعد' : 'Edit assistant'}
              title={isAr ? 'تعديل المساعد' : 'Edit assistant'}
              className="bg-background border-border/70 text-muted-foreground hover:text-foreground shadow-elevation-1 absolute bottom-1.5 end-1.5 flex size-7 items-center justify-center rounded-full border transition-all hover:scale-105"
            >
              <Pencil className="size-3" aria-hidden="true" />
            </Link>
          }
        />
      ) : null}

      {/* Refined slim segmented tabs */}
      <div className="px-4 pb-4">
        <div className="bg-muted/75 flex gap-1 rounded-xl p-1">
          {SIDE_TABS.map(({ id, labelAr, labelEn, Icon }) => {
            const active = sideTab === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSideTab(id)}
                aria-label={isAr ? labelAr : labelEn}
                title={isAr ? labelAr : labelEn}
                className={cn(
                  'relative flex h-8 flex-1 items-center justify-center rounded-lg transition-all',
                  active
                    ? 'bg-background text-foreground shadow-elevation-1'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {id === 1 && approvalsCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="bg-brand absolute top-1.5 end-2.5 size-1.5 rounded-full"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* Scrollable tab content */}
      <div className="border-border/50 flex flex-1 flex-col gap-5 overflow-y-auto border-t px-4 py-4">
        {sideTab === 0 ? (
          <>
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                  {reminders.length > 0
                    ? isAr
                      ? `${reminders.length} مهام مجدولة`
                      : `${reminders.length} scheduled`
                    : isAr
                      ? 'المهام المجدولة'
                      : 'Scheduled tasks'}
                </h3>
                <Link
                  route="tasks.index"
                  className="text-brand text-xs font-medium hover:underline"
                >
                  {isAr ? 'الكل' : 'See all'}
                </Link>
              </div>

              {reminders.length === 0 ? (
                <div className="bg-muted/40 border-border/40 flex items-center gap-3 rounded-lg border px-3 py-2.5">
                  <span className="bg-background/80 text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                    <Clock className="size-4" aria-hidden="true" />
                  </span>
                  <p className="text-muted-foreground text-xs leading-snug">
                    {isAr ? 'لا توجد مهام مجدولة حالياً.' : 'Nothing scheduled yet.'}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {reminders.map((r) => {
                    const RIcon = reminderIcon(r.recurrence)
                    return (
                      <div
                        key={r.id}
                        className="hover:bg-muted/45 -mx-2 flex items-start gap-3 rounded-md px-2 py-1.5 transition-colors"
                      >
                        <span className="bg-muted/75 text-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                          <RIcon className="size-4" aria-hidden="true" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <p
                            dir="auto"
                            className="text-foreground truncate text-[13px] leading-snug font-medium"
                          >
                            {r.body}
                          </p>
                          {r.nextFireAt ? (
                            <p className="text-foreground/85 text-xs leading-snug font-semibold tabular-nums">
                              {formatDate(r.nextFireAt, locale, {
                                day: 'numeric',
                                month: 'short',
                                hour: 'numeric',
                                minute: '2-digit',
                              })}
                            </p>
                          ) : null}
                          <p className="text-muted-foreground text-[11px]">
                            {formatRecurrence(r.recurrence, isAr)}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                  <Link
                    route="tasks.index"
                    className="text-brand pt-1 text-center text-xs font-medium hover:underline"
                  >
                    {isAr ? 'كل المهام المجدولة' : 'All scheduled tasks'}
                  </Link>
                </div>
              )}
            </section>

            <section className="flex flex-col gap-3">
              {activity.length === 0 ? (
                <>
                  <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                    {isAr ? 'آخر النشاط' : 'Recent activity'}
                  </h3>
                  <div className="bg-muted/40 border-border/40 flex items-center gap-3 rounded-lg border px-3 py-2.5">
                    <span className="bg-background/80 text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                      <Check className="size-4" aria-hidden="true" />
                    </span>
                    <p className="text-muted-foreground text-xs">
                      {isAr ? 'لا يوجد نشاط حديث بعد.' : 'No activity yet.'}
                    </p>
                  </div>
                </>
              ) : (
                (() => {
                  const sorted = [...activity].sort((a, b) => {
                    const at = a.occurredAt ? Date.parse(a.occurredAt) : 0
                    const bt = b.occurredAt ? Date.parse(b.occurredAt) : 0
                    return bt - at
                  })
                  const groups: { label: string; items: ChatSidebarActivity[] }[] = []
                  for (const act of sorted) {
                    const label = dayBucketLabel(act.occurredAt, locale, isAr)
                    const last = groups[groups.length - 1]
                    if (last && last.label === label) last.items.push(act)
                    else groups.push({ label, items: [act] })
                  }
                  return groups.map((group) => (
                    <div key={group.label} className="flex flex-col gap-2">
                      <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                        {group.label}
                      </h3>
                      <div className="flex flex-col gap-1">
                        {group.items.map((act) => {
                          const AIcon = activityIcon(act.action)
                          return (
                            <div
                              key={act.id}
                              className="hover:bg-muted/45 -mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors"
                            >
                              <span className="bg-muted/75 text-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                                <AIcon className="size-4" aria-hidden="true" />
                              </span>
                              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <p className="text-foreground truncate text-[13px] leading-snug font-medium">
                                  {formatActivityAction(act.action, isAr)}
                                </p>
                                {act.occurredAt ? (
                                  <p className="text-muted-foreground text-[11px] tabular-nums">
                                    {formatDate(act.occurredAt, locale, { timeStyle: 'short' })}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))
                })()
              )}
            </section>
          </>
        ) : null}

        {sideTab === 1 ? (
          <section className="bg-muted/40 border-border/40 flex flex-col gap-3 rounded-xl border p-3.5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  approvalsCount > 0 ? 'text-brand' : 'text-muted-foreground/70'
                )}
                aria-hidden="true"
              />
              <p className="text-foreground text-[13px] leading-snug font-medium">
                {approvalsCount > 0
                  ? isAr
                    ? `${approvalsCount} قرارات بانتظار موافقتك`
                    : `${approvalsCount} waiting for approval`
                  : isAr
                    ? 'لا توجد موافقات معلّقة.'
                    : 'All caught up — nothing pending.'}
              </p>
            </div>
            <Link
              route="tasks.index"
              className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-full')}
            >
              {isAr ? 'عرض في المهام' : 'Review in Tasks'}
            </Link>
          </section>
        ) : null}

        {sideTab === 2 ? <AssistantMind name={name} documents={documents} memory={memory} /> : null}
      </div>
    </aside>
  )
}
