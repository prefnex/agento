import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import {
  Briefcase,
  Check,
  ChevronRight,
  Circle,
  Clock,
  Gauge,
  HeartPulse,
  Lock,
  Mail,
  Pause,
  Play,
  Shapes,
  Sparkles,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import RemindersSection from '~/components/schedule/reminders_section'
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
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Task = Data.Tasks.Task
type Goal = Data.Tasks.Goal
type Category = Data.Tasks.GoalCategory
type Reminder = Data.Schedule.Reminder

type PageProps = InertiaProps<{
  tasks: Task[]
  goals: Goal[]
  categories: Category[]
  reminders?: Reminder[]
  initialTab?: Tab
  pageMessages?: Record<string, string>
}>

const TASK_FILTERS = ['running', 'waiting', 'done'] as const
type TaskFilter = (typeof TASK_FILTERS)[number]
type Tab = TaskFilter | 'goals' | 'reminders'

const CATEGORY_ICONS: Record<string, typeof HeartPulse> = {
  HeartPulse,
  Users,
  Wallet,
  Briefcase,
  Sparkles,
  Gauge,
  Zap: Gauge,
  Shapes,
}

const TOOL_ICONS: Record<string, typeof Mail> = {
  send_email: Mail,
  mail_send: Mail,
}

function categoryIcon(category: Category | Goal['category']): typeof HeartPulse {
  return (category && CATEGORY_ICONS[category.icon]) || Shapes
}

function categoryLabel(label: Record<string, string>, locale: string, fallback: string): string {
  return label[locale] ?? label.en ?? label.ar ?? fallback
}

export default function Tasks({
  tasks,
  goals,
  categories,
  reminders = [],
  initialTab = 'running',
}: PageProps) {
  const { t, locale } = useTranslation()
  const [taskFilter, setTaskFilter] = useState<TaskFilter>(
    initialTab === 'waiting' || initialTab === 'done' ? initialTab : 'running'
  )
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [pickedCategory, setPickedCategory] = useState<Category | null>(null)
  const [reportingGoal, setReportingGoal] = useState<Goal | null>(null)

  const selected = tasks.find((task) => task.id === selectedId) ?? null
  const visibleTasks = tasks.filter((task) => task.group === taskFilter)
  const runningCount = tasks.filter((task) => task.group === 'running').length
  const waitingCount = tasks.filter((task) => task.group === 'waiting').length
  const doneCount = tasks.filter((task) => task.group === 'done').length

  const statusLabel = (status: string) => {
    const key = `tasks.status.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  const goalStatusLabel = (status: string) => {
    const key = `tasks.goals.status.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  const stepStatusLabel = (status: string) => {
    const key = `tasks.stepStatus.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  const groupedGoals = new Map<string, Goal[]>()
  for (const goal of goals) {
    const key = goal.category?.key ?? '__none__'
    const list = groupedGoals.get(key) ?? []
    list.push(goal)
    groupedGoals.set(key, list)
  }
  // K052-R3: enabled categories first (picker order), then groups
  // whose category was disabled after the goals were created —
  // those goals keep their category label/icon from goal data.
  const renderedKeys = new Set<string>()
  const orderedGoalGroups: Array<{ category: Category | Goal['category']; goals: Goal[] }> = []
  for (const category of categories) {
    const groupGoals = groupedGoals.get(category.key)
    if (groupGoals) {
      orderedGoalGroups.push({ category, goals: groupGoals })
      renderedKeys.add(category.key)
    }
  }
  for (const goal of goals) {
    const key = goal.category?.key
    if (key && !renderedKeys.has(key)) {
      orderedGoalGroups.push({
        category: goal.category,
        goals: groupedGoals.get(key) ?? [],
      })
      renderedKeys.add(key)
    }
  }
  if (groupedGoals.has('__none__')) {
    orderedGoalGroups.push({ category: null, goals: groupedGoals.get('__none__') ?? [] })
  }

  return (
    <AppLayout>
      <Head title={t('tasks.title')} />

      <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6">
        <div className="flex flex-col gap-1">
          <PageHeader title={t('tasks.title')} />
          <p className="text-muted-foreground text-sm">{t('tasks.subtitle')}</p>
        </div>

        {/* Calm 2-panel glass workspace (only 2 surfaces on screen — zero box clutter) */}
        <div className="grid w-full grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)]">
          {/* Panel 1: Tasks + Reminders united seamlessly */}
          <div className="glass-card flex min-w-0 flex-col overflow-hidden rounded-2xl">
            <section className="flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/50 px-6 py-4">
                <div className="flex flex-wrap items-center gap-5">
                  <h2 className="text-foreground text-sm font-semibold">{t('tasks.tabs.tasks')}</h2>
                  <div
                    role="tablist"
                    aria-label={t('tasks.tabs.tasks')}
                    className="flex items-center gap-4"
                  >
                    {TASK_FILTERS.map((filter) => {
                      const count =
                        filter === 'running'
                          ? runningCount
                          : filter === 'waiting'
                            ? waitingCount
                            : doneCount
                      const active = taskFilter === filter
                      return (
                        <button
                          key={filter}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setTaskFilter(filter)}
                          className={`relative pb-1 text-xs font-medium transition-colors ${
                            active
                              ? 'text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {t(`tasks.tabs.${filter}`)}
                          {count > 0 ? (
                            <span className="ms-1 tabular-nums opacity-65">{count}</span>
                          ) : null}
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="bg-brand absolute inset-x-0 -bottom-[17px] h-0.5 rounded-pill"
                            />
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {visibleTasks.length > 0 ? (
                <div className="divide-y divide-border/50">
                  {visibleTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center gap-4 px-6 py-4 transition-colors hover:bg-muted/40"
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 flex-col items-start gap-1 text-start"
                        onClick={() => setSelectedId(task.id)}
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">
                            {task.title ?? task.currentStepTitle}
                          </span>
                          <Badge variant="neutral">{statusLabel(task.status)}</Badge>
                        </span>
                        <span className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
                          <span>
                            {t('tasks.currentStep')}:{' '}
                            {task.currentStepTitle ?? t('tasks.noCurrentStep')}
                          </span>
                          {task.createdAt ? (
                            <span>{formatDate(task.createdAt, locale)}</span>
                          ) : null}
                          <span
                            className="flex items-center gap-1"
                            aria-label={t('tasks.toolsLabel')}
                          >
                            {task.tools.map((tool) => {
                              const Icon = TOOL_ICONS[tool] ?? Wrench
                              return (
                                <span key={tool} title={tool} className="inline-flex">
                                  <Icon aria-hidden="true" className="size-3.5" />
                                  <span className="sr-only">{tool}</span>
                                </span>
                              )
                            })}
                          </span>
                        </span>
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedId(task.id)}
                      >
                        {t('tasks.actions.details')}
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-3.5 px-6 py-7">
                  <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
                    {taskFilter === 'waiting' ? (
                      <Clock className="size-4" aria-hidden="true" />
                    ) : taskFilter === 'done' ? (
                      <Check className="size-4" aria-hidden="true" />
                    ) : (
                      <Sparkles className="size-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-foreground text-sm font-medium">
                      {t(`tasks.empty.${taskFilter}`)}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">{t('tasks.emptyHint')}</p>
                  </div>
                </div>
              )}
            </section>

            <div className="border-t border-border/60">
              <RemindersSection reminders={reminders} embedded />
            </div>
          </div>

          {/* Panel 2: Goals + clean vertical category rows united inside one glass panel */}
          <aside className="glass-card flex min-w-0 flex-col overflow-hidden rounded-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-border/50 px-6 py-4">
              <h2 className="text-foreground text-sm font-semibold">{t('tasks.tabs.goals')}</h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setPickedCategory(null)
                  setCreating(true)
                }}
              >
                {t('tasks.goals.new')}
              </Button>
            </div>
            {goals.length === 0 ? (
              <p className="text-muted-foreground px-6 py-4 text-xs">{t('tasks.empty.goals')}</p>
            ) : (
              orderedGoalGroups.map(({ category, goals: groupGoals }) => (
                <GroupedList
                  key={category?.key ?? '__none__'}
                  title={
                    category
                      ? categoryLabel(category.label, locale, category.key)
                      : t('tasks.goals.uncategorized')
                  }
                >
                  {groupGoals.map((goal) => {
                    const Icon = category ? categoryIcon(category) : Shapes
                    return (
                      <GroupedListRow key={goal.id}>
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span className="flex flex-wrap items-center gap-2">
                            <Icon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="font-medium">{goal.title}</span>
                            <Badge variant="neutral">{goalStatusLabel(goal.status)}</Badge>
                          </span>
                          <span
                            className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
                            role="progressbar"
                            aria-valuenow={goal.progressPercent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={t('tasks.goals.progress')}
                          >
                            <span
                              className="block h-full rounded-full bg-brand"
                              style={{ width: `${goal.progressPercent}%` }}
                            />
                          </span>
                          <span className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                            <span>
                              {t('tasks.goals.progress')}: {goal.progressPercent}%
                            </span>
                            <span>
                              {t('tasks.goals.tasks')}: {goal.linkedTaskCount}
                            </span>
                            {goal.lastUpdateAt ? (
                              <span>
                                {t('tasks.goals.lastUpdate')}:{' '}
                                {formatDate(goal.lastUpdateAt, locale)}
                              </span>
                            ) : null}
                            {goal.nextReportAt ? (
                              <span>
                                {t('tasks.goals.nextReport')}:{' '}
                                {formatDate(goal.nextReportAt, locale)}
                              </span>
                            ) : null}
                          </span>
                        </div>
                        <span className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setReportingGoal(goal)}
                          >
                            {t('tasks.goals.reportProgress')}
                          </Button>
                          {goal.status !== 'done' ? (
                            <Form
                              route="tasks.goals.update"
                              routeParams={{ id: goal.id }}
                              method="patch"
                              options={{ preserveScroll: true }}
                            >
                              <input type="hidden" name="status" value="done" />
                              <Button type="submit" variant="ghost" size="sm">
                                {t('tasks.goals.markDone')}
                              </Button>
                            </Form>
                          ) : null}
                          {goal.status !== 'archived' ? (
                            <Form
                              route="tasks.goals.update"
                              routeParams={{ id: goal.id }}
                              method="patch"
                              options={{ preserveScroll: true }}
                            >
                              <input type="hidden" name="status" value="archived" />
                              <Button type="submit" variant="ghost" size="sm">
                                {t('tasks.goals.archive')}
                              </Button>
                            </Form>
                          ) : null}
                        </span>
                      </GroupedListRow>
                    )
                  })}
                </GroupedList>
              ))
            )}

            {categories.length > 0 ? (
              <div className="border-t border-border/60">
                <p className="text-muted-foreground px-6 pb-1 pt-4 text-xs font-medium">
                  {t('tasks.goals.new')}
                </p>
                <div className="divide-y divide-border/40 pb-2">
                  {categories.map((category) => {
                    const Icon = categoryIcon(category)
                    return (
                      <button
                        key={category.id}
                        type="button"
                        className="group flex w-full items-center gap-3.5 px-6 py-3 text-start transition-colors hover:bg-muted/50"
                        onClick={() => {
                          setPickedCategory(category)
                          setCreating(true)
                        }}
                      >
                        <Icon
                          className="text-muted-foreground group-hover:text-brand size-4 shrink-0 transition-colors"
                          aria-hidden="true"
                        />
                        <span className="text-foreground min-w-0 flex-1 text-sm font-medium">
                          {categoryLabel(category.label, locale, category.key)}
                        </span>
                        <ChevronRight
                          className="text-muted-foreground size-4 shrink-0 opacity-50 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5"
                          aria-hidden="true"
                        />
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <DialogContent>
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  {selected.title ?? selected.currentStepTitle}
                  <Badge variant="neutral">{statusLabel(selected.status)}</Badge>
                </DialogTitle>
                <DialogDescription>
                  {t('tasks.approvals.title')}:{' '}
                  {t('tasks.approvals.count', { count: selected.approvalsCount })}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-4">
                <section>
                  <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t('tasks.plan.title')}
                  </h3>
                  {selected.steps.length > 0 ? (
                    <ul className="flex flex-col gap-1">
                      {selected.steps.map((step) => (
                        <li key={step.seq} className="flex items-center gap-2 text-sm">
                          {step.status === 'succeeded' ? (
                            <Check aria-hidden="true" className="size-4 shrink-0 text-brand" />
                          ) : (
                            <Circle
                              aria-hidden="true"
                              className="size-4 shrink-0 text-muted-foreground"
                            />
                          )}
                          <span className="flex-1">{step.title}</span>
                          {step.sensitive ? (
                            <Lock aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          ) : null}
                          <Badge variant="neutral">{stepStatusLabel(step.status)}</Badge>
                          {step.status === 'skipped' && step.sensitive ? (
                            <Form
                              route="tasks.requestApproval"
                              routeParams={{ id: selected.id }}
                              method="post"
                              options={{ preserveScroll: true }}
                            >
                              <input type="hidden" name="stepId" value={step.id} />
                              <Button type="submit" variant="secondary" size="sm">
                                {t('tasks.actions.requestApproval')}
                              </Button>
                            </Form>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t('tasks.plan.empty')}</p>
                  )}
                </section>

                <section>
                  <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t('tasks.timeline.title')}
                  </h3>
                  <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                    {selected.createdAt ? (
                      <li className="flex items-center gap-2">
                        <Clock aria-hidden="true" className="size-3.5" />
                        {t('tasks.timeline.created')}: {formatDate(selected.createdAt, locale)}
                      </li>
                    ) : null}
                    {selected.startedAt ? (
                      <li className="flex items-center gap-2">
                        <Clock aria-hidden="true" className="size-3.5" />
                        {t('tasks.timeline.started')}: {formatDate(selected.startedAt, locale)}
                      </li>
                    ) : null}
                    {selected.finishedAt ? (
                      <li className="flex items-center gap-2">
                        <Clock aria-hidden="true" className="size-3.5" />
                        {t('tasks.timeline.finished')}: {formatDate(selected.finishedAt, locale)}
                      </li>
                    ) : null}
                  </ul>
                </section>

                <section>
                  <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t('tasks.result.title')}
                  </h3>
                  <Card className="p-3">
                    <p className="text-sm">{selected.resultSummary ?? t('tasks.result.empty')}</p>
                  </Card>
                </section>

                <div className="flex flex-wrap items-center gap-2">
                  {(selected.status === 'queued' ||
                    selected.status === 'waiting_input' ||
                    selected.status === 'running' ||
                    selected.status === 'waiting_approval') && (
                    <Form
                      route="tasks.pause"
                      routeParams={{ id: selected.id }}
                      method="post"
                      options={{ preserveScroll: true }}
                    >
                      <Button type="submit" variant="secondary" size="sm">
                        <Pause aria-hidden="true" className="size-3.5" />
                        {t('tasks.actions.pause')}
                      </Button>
                    </Form>
                  )}
                  {(selected.status === 'paused' || selected.status === 'waiting_input') && (
                    <Form
                      route="tasks.resume"
                      routeParams={{ id: selected.id }}
                      method="post"
                      options={{ preserveScroll: true }}
                    >
                      <Button type="submit" variant="secondary" size="sm">
                        <Play aria-hidden="true" className="size-3.5" />
                        {t('tasks.actions.resume')}
                      </Button>
                    </Form>
                  )}
                  {selected.status !== 'completed' &&
                    selected.status !== 'failed' &&
                    selected.status !== 'cancelled' && (
                      <Form
                        route="tasks.cancel"
                        routeParams={{ id: selected.id }}
                        method="post"
                        options={{ preserveScroll: true }}
                      >
                        <Button type="submit" variant="ghost" size="sm">
                          <X aria-hidden="true" className="size-3.5" />
                          {t('tasks.actions.cancel')}
                        </Button>
                      </Form>
                    )}
                  <span className="text-xs text-muted-foreground">
                    {t('tasks.actions.cancelNote')}
                  </span>
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('tasks.goals.new')}</DialogTitle>
            <DialogDescription>{t('tasks.goals.pickCategory')}</DialogDescription>
          </DialogHeader>
          {!pickedCategory ? (
            <div className="grid grid-cols-2 gap-2">
              {categories.map((category) => {
                const Icon = categoryIcon(category)
                return (
                  <Button
                    key={category.id}
                    type="button"
                    variant="secondary"
                    className="justify-start"
                    onClick={() => setPickedCategory(category)}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    {categoryLabel(category.label, locale, category.key)}
                  </Button>
                )
              })}
            </div>
          ) : (
            <Form
              route="tasks.goals.store"
              method="post"
              options={{ preserveScroll: true }}
              onSuccess={() => setCreating(false)}
            >
              {({ processing }) => (
                <div className="flex flex-col gap-3">
                  <input type="hidden" name="categoryId" value={pickedCategory.id} />
                  <Field>
                    <FieldLabel>{t('tasks.goals.title')}</FieldLabel>
                    <Input
                      name="title"
                      required
                      placeholder={t('tasks.goals.titlePlaceholder')}
                      autoFocus
                    />
                  </Field>
                  <div className="flex items-center gap-2">
                    <Button type="submit" disabled={processing}>
                      {t('tasks.goals.create')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setPickedCategory(null)}>
                      {t('tasks.goals.cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </Form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={reportingGoal !== null}
        onOpenChange={(open) => !open && setReportingGoal(null)}
      >
        <DialogContent>
          {reportingGoal ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('tasks.goals.reportProgress')}</DialogTitle>
                <DialogDescription>{reportingGoal.title}</DialogDescription>
              </DialogHeader>
              <Form
                route="tasks.goals.update"
                routeParams={{ id: reportingGoal.id }}
                method="patch"
                options={{ preserveScroll: true }}
                onSuccess={() => setReportingGoal(null)}
              >
                {({ processing }) => (
                  <div className="flex flex-col gap-3">
                    <Field>
                      <FieldLabel>{t('tasks.goals.percent')}</FieldLabel>
                      <Input
                        name="percent"
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        required
                        defaultValue={reportingGoal.progressPercent}
                        autoFocus
                      />
                    </Field>
                    <div className="flex items-center gap-2">
                      <Button type="submit" disabled={processing}>
                        {t('tasks.goals.save')}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setReportingGoal(null)}>
                        {t('tasks.goals.cancel')}
                      </Button>
                    </div>
                  </div>
                )}
              </Form>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </AppLayout>
  )
}
