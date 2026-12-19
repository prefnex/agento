import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import GoalService from '#services/tasks/goal_service'
import GoalNotFoundException from '#exceptions/tasks/goal_not_found_exception'
import GoalCategoryNotFoundException from '#exceptions/tasks/goal_category_not_found_exception'
import GoalCategoryDisabledException from '#exceptions/tasks/goal_category_disabled_exception'
import InvalidGoalRequestException from '#exceptions/tasks/invalid_goal_request_exception'
import type { Actor } from '#services/actor'

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Goals Tester', email, password: 'secret-password' })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

test.group('Goals (K052)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('user creates a goal from the health category and finds it with progress (TSK-01/14, AC11)', async ({
    assert,
  }) => {
    const user = await createUser('goals-health@test.local')
    const goals = await app.container.make(GoalService)

    const goal = await goals.createGoal(actorFor(user), {
      categoryKey: 'health',
      title: 'Run a 10k',
    })
    assert.equal(goal.status, 'active')
    assert.equal(goal.progressPercent, 0)
    assert.isNotNull(goal.nextReportAt)
    assert.isNotNull(goal.categoryId)

    const listed = await goals.listGoalsForUser(user.id)
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].id, goal.id)
    assert.equal(listed[0].title, 'Run a 10k')

    const categories = await goals.listEnabledCategories()
    assert.include(
      categories.map((c) => c.key),
      'health'
    )
    const health = categories.find((c) => c.key === 'health')
    assert.equal(health?.label.ar, 'صحة')
    assert.equal(health?.label.en, 'Health')
  })

  test('category is required and must exist; progress validates and reschedules (TSK-10/14)', async ({
    assert,
  }) => {
    const user = await createUser('goals-category@test.local')
    const goals = await app.container.make(GoalService)
    const actor = actorFor(user)

    await assert.rejects(
      () => goals.createGoal(actor, { categoryKey: 'nope', title: 'X' }),
      GoalCategoryNotFoundException
    )
    await assert.rejects(
      () => goals.createGoal(actor, { title: 'No category' }),
      GoalCategoryNotFoundException
    )

    const goal = await goals.createGoal(actor, { categoryKey: 'work', title: 'Get promoted' })
    await assert.rejects(
      () => goals.reportProgress(actor, goal.id, 101),
      InvalidGoalRequestException
    )
    await assert.rejects(
      () => goals.reportProgress(actor, goal.id, -1),
      InvalidGoalRequestException
    )

    const before = goal.nextReportAt
    const reported = await goals.reportProgress(actor, goal.id, 40)
    assert.equal(reported.progressPercent, 40)
    assert.equal(reported.status, 'active')
    assert.isTrue(reported.nextReportAt!.toMillis() >= before!.toMillis())

    const done = await goals.reportProgress(actor, goal.id, 100)
    assert.equal(done.status, 'done')

    const reopened = await goals.reportProgress(actor, goal.id, 90)
    assert.equal(reopened.status, 'active')
  })

  test('disabled category refuses new goals but existing goals keep theirs (TSK-14)', async ({
    assert,
  }) => {
    const user = await createUser('goals-disabled@test.local')
    const admin: Actor = { userId: user.id, via: 'admin' }
    const goals = await app.container.make(GoalService)

    const existing = await goals.createGoal(actorFor(user), {
      categoryKey: 'finance',
      title: 'Save for a trip',
    })

    const allCategories = await goals.listAllCategories()
    const finance = allCategories.find((c) => c.key === 'finance')
    assert.isDefined(finance)
    await goals.updateCategory(admin, finance!.id, { enabled: false })

    await assert.rejects(
      () => goals.createGoal(actorFor(user), { categoryKey: 'finance', title: 'Another' }),
      GoalCategoryDisabledException
    )

    const listed = await goals.listGoalsForUser(user.id)
    assert.lengthOf(listed, 1)
    assert.equal(listed[0].id, existing.id)
    assert.equal(listed[0].categoryId, finance!.id)
    const enabledAfter = await goals.listEnabledCategories()
    assert.isFalse(enabledAfter.some((c) => c.key === 'finance'))
  })

  test('foreign goal reads and writes 404; archive keeps the row', async ({ assert }) => {
    const owner = await createUser('goals-owner@test.local')
    const foreign = await createUser('goals-foreign@test.local')
    const goals = await app.container.make(GoalService)

    const goal = await goals.createGoal(actorFor(owner), {
      categoryKey: 'interests',
      title: 'Learn piano',
    })
    await assert.rejects(() => goals.getForUser(foreign.id, goal.id), GoalNotFoundException)
    await assert.rejects(
      () => goals.reportProgress(actorFor(foreign), goal.id, 10),
      GoalNotFoundException
    )
    await assert.rejects(() => goals.archiveGoal(actorFor(foreign), goal.id), GoalNotFoundException)

    const archived = await goals.archiveGoal(actorFor(owner), goal.id)
    assert.equal(archived.status, 'archived')
    assert.lengthOf(await goals.listGoalsForUser(owner.id), 1)
  })
})
