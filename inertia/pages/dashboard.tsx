import { Head, usePage } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { Bell, CheckCircle2, Lightbulb, ListChecks } from 'lucide-react'
import AppLayout from '~/layouts/app'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Badge } from '~/components/ui/badge'
import { buttonVariants } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { InertiaProps } from '~/types'

type DashboardTaskSummary = {
  id: string
  title: string
  status: string
  currentStep: number
  totalSteps: number
  progressPercent: number
  approvalsCount: number
}

type DashboardIdeaSummary = {
  id: string
  title: string
  body: string
}

type DashboardReminderSummary = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
  kind: string
}

type DashboardActivitySummary = {
  id: string
  action: string
  service: string | null
  result: string
  occurredAt: string | null
}

type PageProps = InertiaProps<{
  runningTasks?: DashboardTaskSummary[]
  completedTasksCount?: number
  pendingApprovalsCount?: number
  featuredIdea?: DashboardIdeaSummary | null
  upcomingReminders?: DashboardReminderSummary[]
  recentActivity?: DashboardActivitySummary[]
  settingsSection?: string
  pageMessages?: Record<string, string>
}>

function formatTime(iso: string | null, locale: string): string {
  if (!iso) return '—'
  try {
    const date = new Date(iso)
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  } catch {
    return '—'
  }
}

function greetingKey(): 'dashboard.greetingMorning' | 'dashboard.greetingEvening' {
  const hour = new Date().getHours()
  return hour < 17 ? 'dashboard.greetingMorning' : 'dashboard.greetingEvening'
}

export default function Dashboard({
  user,
  locale,
  runningTasks = [],
  completedTasksCount = 0,
  pendingApprovalsCount = 0,
  featuredIdea = null,
  upcomingReminders = [],
  recentActivity = [],
}: PageProps) {
  const { t } = useTranslation()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary
  const name = user?.fullName?.trim() || user?.email || ''
  const assistantName = assistantSummary?.name || t('dashboard.assistantFallbackName')
  const statusState = assistantSummary?.status.state ?? 'idle'

  return (
    <>
      <Head title={t('dashboard.title')} />

      <div className="flex w-full flex-col gap-6 lg:flex-row lg:items-start">
        {/* Main column (Home.dc.html) */}
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <header className="flex flex-col gap-1">
            <h1 className="text-3xl font-semibold tracking-tight">{t(greetingKey(), { name })}</h1>
            <p className="text-muted-foreground text-sm sm:text-base">
              {t('dashboard.summary', {
                completed: completedTasksCount,
                pending: pendingApprovalsCount,
              })}
            </p>
          </header>

          {/* Pending decisions / approvals */}
          {pendingApprovalsCount > 0 ? (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-muted-foreground text-xs font-medium">
                  {t('dashboard.pendingTitle', { count: pendingApprovalsCount })}
                </h2>
                <Link route="tasks.index" className="text-brand text-xs hover:underline">
                  {t('dashboard.viewAll')}
                </Link>
              </div>
              <Card className="flex-row flex-wrap items-center gap-4">
                <div className="bg-brand-soft text-brand flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold">
                    {t('dashboard.pendingCardTitle', { count: pendingApprovalsCount })}
                  </h3>
                  <p className="text-muted-foreground text-xs">{t('dashboard.pendingCardHint')}</p>
                </div>
                <Link
                  route="tasks.index"
                  className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                >
                  {t('dashboard.reviewNow')}
                </Link>
              </Card>
            </section>
          ) : null}

          {/* Running now */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-muted-foreground text-xs font-medium">
                {t('dashboard.runningTitle')}
              </h2>
              <Link route="tasks.index" className="text-brand text-xs hover:underline">
                {t('dashboard.allTasks')}
              </Link>
            </div>
            {runningTasks.length > 0 ? (
              <div className="flex flex-col gap-3">
                {runningTasks.map((task) => (
                  <Card key={task.id} className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="truncate text-sm font-semibold">{task.title}</h3>
                      <Badge variant="brand">
                        {task.totalSteps > 0
                          ? t('dashboard.stepProgress', {
                              current: task.currentStep,
                              total: task.totalSteps,
                            })
                          : t('dashboard.runningBadge')}
                      </Badge>
                    </div>
                    <div
                      className="bg-muted h-2 w-full overflow-hidden rounded-pill"
                      role="progressbar"
                      aria-label={t('dashboard.taskProgress')}
                      aria-valuenow={task.progressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <span
                        className="bg-brand block h-full rounded-pill transition-all"
                        style={{ width: `${task.progressPercent}%` }}
                      />
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <Card className="flex-row items-center gap-3">
                <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <ListChecks className="size-5" aria-hidden="true" />
                </div>
                <p className="text-muted-foreground text-sm">{t('dashboard.noRunningTasks')}</p>
              </Card>
            )}
          </section>

          {/* Idea from your assistant */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-muted-foreground text-xs font-medium">
                {t('dashboard.ideaTitle')}
              </h2>
              <Link route="tasks.ideas.index" className="text-brand text-xs hover:underline">
                {t('dashboard.allIdeas')}
              </Link>
            </div>
            {featuredIdea ? (
              <Card className="flex-row flex-wrap items-center gap-4">
                <div className="bg-brand-soft text-brand flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <Lightbulb className="size-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 basis-[240px]">
                  <h3 className="text-sm font-semibold">{featuredIdea.title}</h3>
                  <p className="text-muted-foreground line-clamp-2 text-xs">{featuredIdea.body}</p>
                </div>
                <Link
                  route="tasks.ideas.index"
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                >
                  {t('dashboard.startIdea')}
                </Link>
              </Card>
            ) : (
              <Card className="flex-row items-center gap-3">
                <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <Lightbulb className="size-5" aria-hidden="true" />
                </div>
                <p className="text-muted-foreground text-sm">{t('dashboard.noIdeas')}</p>
              </Card>
            )}
          </section>

          {/* Coming up */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-muted-foreground text-xs font-medium">
                {t('dashboard.upcomingTitle')}
              </h2>
              <Link
                route="tasks.index"
                qs={{ tab: 'reminders' }}
                className="text-brand text-xs hover:underline"
              >
                {t('dashboard.viewAll')}
              </Link>
            </div>
            {upcomingReminders.length > 0 ? (
              <GroupedList>
                {upcomingReminders.map((reminder) => (
                  <GroupedListRow key={reminder.id}>
                    <div className="flex w-full items-center gap-3">
                      <span className="w-16 shrink-0 text-sm font-semibold tabular-nums">
                        {formatTime(reminder.nextFireAt, locale)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm">{reminder.body}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {reminder.recurrence ? t('dashboard.recurring') : t('dashboard.oneTime')}
                      </span>
                    </div>
                  </GroupedListRow>
                ))}
              </GroupedList>
            ) : (
              <Card className="flex-row items-center gap-3">
                <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <Bell className="size-5" aria-hidden="true" />
                </div>
                <p className="text-muted-foreground text-sm">{t('dashboard.noReminders')}</p>
              </Card>
            )}
          </section>
        </div>

        {/* Side column (Home.dc.html) */}
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[320px] xl:w-[340px]">
          <div className="glass-regular flex flex-col items-center gap-3.5 rounded-2xl p-5 text-center">
            {assistantSummary ? (
              <AssistantAvatar
                preset={assistantSummary.avatarPreset ?? 'blob'}
                size={88}
                status={statusState}
                label={t('common.assistant.avatar.label')}
              />
            ) : null}
            <div>
              <p className="text-base font-semibold">{assistantName}</p>
              <p className="text-muted-foreground mt-1 flex items-center justify-center gap-1.5 text-xs">
                <span
                  className={cn(
                    'inline-block size-2 rounded-pill',
                    statusState === 'working'
                      ? 'bg-brand'
                      : statusState === 'paused'
                        ? 'bg-warning'
                        : 'bg-success'
                  )}
                />
                <span>{t(`common.assistant.status.${statusState}`)}</span>
              </p>
            </div>
            <Link
              route="chats.index"
              className={cn(buttonVariants({ variant: 'secondary' }), 'w-full')}
            >
              {t('dashboard.openChat')}
            </Link>
            <Link route="memory.index" className="text-brand text-xs hover:underline">
              {t('dashboard.personalityAndMemory')}
            </Link>
          </div>

          <Card className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t('dashboard.recentActivityTitle')}</h2>
            </div>
            {recentActivity.length > 0 ? (
              <div className="flex flex-col gap-2">
                {recentActivity.map((item) => (
                  <p key={item.id} className="text-muted-foreground truncate text-xs">
                    {item.action}
                    {item.occurredAt ? ` · ${formatTime(item.occurredAt, locale)}` : ''}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">{t('dashboard.noActivity')}</p>
            )}
          </Card>
        </aside>
      </div>
    </>
  )
}

Dashboard.layout = [AppLayout]
