import { inject } from '@adonisjs/core'
import type Goal from '#models/goal'
import type GoalCategory from '#models/goal_category'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import ApprovalService from '#services/approvals/approval_service'
import ConversationService, { TASK_STATUSES } from '#services/conversations/conversation_service'
import { taskGroup, type TaskResource } from '#transformers/tasks/task_transformer'
import type { GoalResource } from '#transformers/tasks/goal_transformer'
import type { GoalCategoryResource } from '#transformers/tasks/goal_category_transformer'

function labelOf(category: GoalCategory | null): Record<string, string> | null {
  if (!category) {
    return null
  }
  const raw = category.label
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
}

function toCategoryResource(category: GoalCategory): GoalCategoryResource {
  return {
    id: category.id,
    key: category.key,
    label: labelOf(category) ?? {},
    icon: category.icon,
    sortOrder: category.sortOrder,
    enabled: category.enabled,
  }
}

/**
 * Read side of the `/tasks` dashboard (K052, screens §3.6): every
 * owned task with its plan steps and linked-approval count, the
 * goals with progress + linked-task counts, and the enabled
 * categories the create-goal picker offers (disabled ones never
 * reach the picker; existing goals keep theirs).
 */
@inject()
export default class TasksDashboardService {
  constructor(
    private goals: GoalService,
    private planning: TaskPlanningService,
    private approvals: ApprovalService,
    private conversations: ConversationService
  ) {}

  async getDashboard(userId: string): Promise<{
    tasks: TaskResource[]
    goals: GoalResource[]
    categories: GoalCategoryResource[]
  }> {
    const [views, goalRows, enabledCategories, allCategories] = await Promise.all([
      this.planning.listTaskViews(userId, TASK_STATUSES),
      this.goals.listGoalsForUser(userId),
      this.goals.listEnabledCategories(),
      this.goals.listAllCategories(),
    ])
    const perTaskCounts = await this.approvals.countApprovalsPerTask(
      userId,
      views.map((view) => view.id)
    )
    const tasks: TaskResource[] = views.map((view) => ({
      ...view,
      group: taskGroup(view.status),
      approvalsCount: perTaskCounts[view.id] ?? 0,
    }))

    const categoryById = new Map(allCategories.map((c) => [c.id, c]))
    const linkedCounts = await this.conversations.countTasksForGoals(
      userId,
      goalRows.map((goal: Goal) => goal.id)
    )
    const goals: GoalResource[] = goalRows.map((goal: Goal) => {
      const category = goal.categoryId !== null ? (categoryById.get(goal.categoryId) ?? null) : null
      return {
        id: goal.id,
        title: goal.title,
        status: goal.status,
        progressPercent: goal.progressPercent,
        category: category
          ? {
              id: category.id,
              key: category.key,
              label: labelOf(category) ?? {},
              icon: category.icon,
            }
          : null,
        linkedTaskCount: linkedCounts[goal.id] ?? 0,
        nextReportAt: goal.nextReportAt?.toISO() ?? null,
        lastUpdateAt: goal.updatedAt?.toISO() ?? null,
        createdAt: goal.createdAt?.toISO() ?? null,
      }
    })

    return {
      tasks,
      goals,
      categories: enabledCategories.map(toCategoryResource),
    }
  }

  /** All categories for the admin page (including disabled). */
  async listAllCategoryResources(): Promise<GoalCategoryResource[]> {
    const categories = await this.goals.listAllCategories()
    return categories.map(toCategoryResource)
  }
}
