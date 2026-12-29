import { inject } from '@adonisjs/core'
import ActivityService from '#services/activity/activity_service'
import MemoryService from '#services/memory/memory_service'
import ReminderService from '#services/schedule/reminder_service'
import TasksDashboardService from '#services/tasks/tasks_dashboard_service'

const REMINDERS_SHOWN = 4
const ACTIVITY_SHOWN = 5

export type ChatSidebarReminder = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
}

export type ChatSidebarActivity = {
  id: string
  action: string
  occurredAt: string | null
}

export type ChatSidebarMemory = {
  counts: { fact: number; person: number; commitment: number; preference: number }
  latest: {
    id: string
    content: string
    type: string
    pending: boolean
    createdAt: string
  } | null
}

export type ChatSidebar = {
  upcomingReminders: ChatSidebarReminder[]
  recentActivity: ChatSidebarActivity[]
  pendingApprovalsCount: number
  memorySummary: ChatSidebarMemory
}

function valueOf<T>(result: PromiseSettledResult<T[]>): T[] {
  return result.status === 'fulfilled' ? result.value : []
}

/**
 * The panel beside the chat: the nearest reminders, the latest activity,
 * how many approvals wait and a memory summary. A part that fails to
 * load is empty, so it never takes the chat down with it.
 */
@inject()
export default class ChatSidebarService {
  constructor(
    private reminders: ReminderService,
    private activity: ActivityService,
    private tasksDashboard: TasksDashboardService,
    private memory: MemoryService
  ) {}

  async forUser(userId: string): Promise<ChatSidebar> {
    const [reminders, activity, dashboard, savedMemories, pendingMemories] =
      await Promise.allSettled([
        this.reminders.listRemindersForUser(userId),
        this.activity.listForUser(userId),
        this.tasksDashboard.getDashboard(userId),
        this.memory.listSaved(userId),
        this.memory.listPending(userId),
      ])

    const saved = valueOf(savedMemories)
    const counts = { fact: 0, person: 0, commitment: 0, preference: 0 }
    for (const { type } of saved) {
      if (Object.hasOwn(counts, type)) {
        counts[type as keyof typeof counts] += 1
      }
    }
    // A memory waiting for the user's decision comes before a saved one.
    const pending = valueOf(pendingMemories).at(0)
    const latest = pending ?? saved.at(0)

    return {
      upcomingReminders: valueOf(reminders)
        .filter((reminder) => reminder.status === 'active')
        .sort(
          (a, b) =>
            (a.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER) -
            (b.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER)
        )
        .slice(0, REMINDERS_SHOWN)
        .map(({ id, body, nextFireAt, recurrence }) => ({
          id,
          body,
          nextFireAt: nextFireAt?.toISO() ?? null,
          recurrence,
        })),
      recentActivity: valueOf(activity)
        .slice(0, ACTIVITY_SHOWN)
        .map(({ id, action, occurredAt }) => ({ id, action, occurredAt })),
      pendingApprovalsCount:
        dashboard.status === 'fulfilled'
          ? dashboard.value.tasks.reduce((sum, task) => sum + (task.approvalsCount ?? 0), 0)
          : 0,
      memorySummary: {
        counts,
        latest: latest
          ? {
              id: latest.id,
              content: latest.content,
              type: latest.type,
              pending: pending !== undefined,
              createdAt: latest.createdAt,
            }
          : null,
      },
    }
  }
}
