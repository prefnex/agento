import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import User from '#models/user'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Memory from '#models/memory'
import AssistantIdea from '#models/assistant_idea'
import ActivityLog from '#models/activity_log'
import AssistantToolRegistry from '#agent/tools/registry'
import type { AssistantTool } from '#contracts/assistant_tool'
import AiGateway, {
  type AiGenerateTextInput,
  type AiGenerateTextResult,
} from '#contracts/ai_gateway'
import ConversationService from '#services/conversations/conversation_service'
import GoalService from '#services/tasks/goal_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import AssistantIdeasService, {
  ideaDedupeHash,
  ideasRefreshJobId,
} from '#services/tasks/assistant_ideas_service'
import AssistantIdeaRepository from '#repositories/tasks/assistant_idea_repository'
import MemoryService from '#services/memory/memory_service'
import OutboxService from '#services/queue/outbox_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ActivityService from '#services/activity/activity_service'
import UserRecipientService from '#services/account/user_recipient_service'
import DeviceService from '#services/account/device_service'
import IdeaNotFoundException from '#exceptions/tasks/idea_not_found_exception'
import InvalidIdeaRequestException from '#exceptions/tasks/invalid_idea_request_exception'
import InvalidTaskPlanException from '#exceptions/tasks/invalid_task_plan_exception'
import IdeasRefreshRateLimitedException from '#exceptions/tasks/ideas_refresh_rate_limited_exception'
import type { Actor } from '#services/actor'

/** Scripted gateway (K039 pattern): each call consumes one canned reply. */
class FakeGateway extends AiGateway {
  replies: string[] = []
  inputs: AiGenerateTextInput[] = []

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    this.inputs.push(JSON.parse(JSON.stringify(input)) as AiGenerateTextInput)
    return {
      text: this.replies.shift() ?? '{"ideas":[]}',
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: 0,
      modelId: 'fake-model',
      providerId: 'fake-provider',
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(): Promise<never> {
    throw new Error('streamText not used in ideas tests')
  }

  async embed(): Promise<never> {
    throw new Error('embed not used in ideas tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

function fakeTool(name: string, sensitive: boolean): AssistantTool {
  return {
    name,
    category: 'gmail',
    description: `fake ${name}`,
    sensitive,
    execution: 'inline',
    parametersSchema: { type: 'object', properties: {} },
    parametersValidator: vine.create({}),
    async execute() {
      return { ok: true }
    },
  }
}

async function makeIdeasService(gateway: FakeGateway): Promise<AssistantIdeasService> {
  const registry = new AssistantToolRegistry()
  registry.register(fakeTool('read_inbox', false))
  registry.register(fakeTool('send_email', true))
  const planning = new TaskPlanningService(
    await app.container.make(ConversationService),
    await app.container.make(GoalService),
    registry,
    await app.container.make(InstanceSettingStoreService),
    await app.container.make(ActivityService),
    await app.container.make(UserRecipientService),
    await app.container.make(OutboxService)
  )
  return new AssistantIdeasService(
    gateway,
    registry,
    new AssistantIdeaRepository(),
    await app.container.make(GoalService),
    planning,
    await app.container.make(ConversationService),
    await app.container.make(MemoryService),
    await app.container.make(UserRecipientService),
    await app.container.make(InstanceSettingStoreService),
    await app.container.make(ActivityService)
  )
}

async function createUser(email: string): Promise<User> {
  return User.create({ fullName: 'Ideas Tester', email, password: 'secret-password' })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

function ideasReply(ideas: unknown[]): string {
  return JSON.stringify({ ideas })
}

function taskIdea(title: string) {
  return {
    category: 'health',
    title,
    body: 'Based on what you told me, this would help.',
    action: {
      kind: 'task',
      draft: { steps: [{ kind: 'model', title: 'Do the thing' }] },
    },
  }
}

async function seedCommitment(user: User, content: string): Promise<void> {
  await Memory.create({
    userId: user.id,
    type: 'commitment',
    content,
    sensitive: false,
    source: 'dashboard',
    sourceMessageId: null,
    sourceConnectionId: null,
    confirmedAt: DateTime.now(),
  })
}

test.group('Assistant ideas generation (K054)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('grounded suggestion lands on the page bundle from seeded goal and commitment (P012 AC9)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-grounded@test.local')
    const goals = await app.container.make(GoalService)
    const health = await goals.createGoal(actorFor(user), {
      categoryKey: 'health',
      title: 'Run a 10k',
    })
    await goals.reportProgress(actorFor(user), health.id, 25)
    await seedCommitment(user, 'Dentist appointment on Friday at 9am')

    const gateway = new FakeGateway()
    gateway.replies.push(
      ideasReply([
        {
          category: 'health',
          title: 'Prepare a Friday training plan',
          body: 'You have a dentist visit Friday morning; a light plan still fits your 10k goal.',
          action: {
            kind: 'task',
            draft: {
              goalId: health.id,
              steps: [{ kind: 'model', title: 'Draft the Friday plan' }],
            },
          },
        },
      ])
    )
    const ideas = await makeIdeasService(gateway)

    const result = await ideas.generateForUser(user.id)
    assert.lengthOf(result.created, 1)
    assert.equal(result.created[0].status, 'suggested')

    // The gateway bundle was grounded in the seeded context.
    const bundleText = JSON.stringify(gateway.inputs[0].messages)
    assert.include(bundleText, 'Run a 10k')
    assert.include(bundleText, 'Dentist appointment on Friday at 9am')

    const open = await ideas.listOpenForUser(user.id)
    assert.lengthOf(open, 1)
    assert.equal(open[0].title, 'Prepare a Friday training plan')

    const suggested = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'idea.suggested')
    assert.lengthOf(suggested, 1)
    const params = suggested[0].params as Record<string, unknown>
    assert.equal(params.kind, 'task')
    assert.equal(params.category, 'health')
    assert.notInclude(JSON.stringify(params), 'Based on what you told me')
  })

  test('starting a task idea creates the planned task and links it; idea leaves the open list (TSK-13)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-start-task@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(ideasReply([taskIdea('Summarize my inbox')]))
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)

    const started = await ideas.startIdea(actorFor(user), created[0].id)
    assert.equal(started.status, 'started')
    assert.isNotNull(started.startedTaskId)
    const task = await Task.findOrFail(started.startedTaskId!)
    assert.equal(task.title, 'Summarize my inbox')
    assert.equal(task.status, 'queued')

    assert.lengthOf(await ideas.listOpenForUser(user.id), 0)
    // A second start refuses.
    await assert.rejects(
      () => ideas.startIdea(actorFor(user), created[0].id),
      InvalidIdeaRequestException
    )
  })

  test('starting a goal idea creates the goal through GoalService and links it', async ({
    assert,
  }) => {
    const user = await createUser('ideas-start-goal@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(
      ideasReply([
        {
          category: 'finance',
          title: 'Start a gold savings goal',
          body: 'You mentioned tracking gold prices.',
          action: {
            kind: 'goal',
            draft: { title: 'Save for gold', categoryKey: 'finance', reportEvery: '30 days' },
          },
        },
      ])
    )
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)
    assert.lengthOf(created, 1)

    const started = await ideas.startIdea(actorFor(user), created[0].id)
    assert.equal(started.status, 'started')
    assert.isNotNull(started.startedGoalId)
    const goals = await app.container.make(GoalService)
    const goal = await goals.getForUser(user.id, started.startedGoalId!)
    assert.equal(goal.title, 'Save for gold')
    assert.lengthOf(await ideas.listOpenForUser(user.id), 0)
  })

  test('double start creates exactly one task; the loser creates nothing (K054-R2)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-r2-double@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(ideasReply([taskIdea('Claim me once')]))
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)

    await ideas.startIdea(actorFor(user), created[0].id)
    await assert.rejects(
      () => ideas.startIdea(actorFor(user), created[0].id),
      InvalidIdeaRequestException
    )
    assert.lengthOf(await Task.query().where('user_id', user.id), 1)
  })

  test('pre-claimed idea refuses start and creates zero tasks (K054-R2)', async ({ assert }) => {
    const user = await createUser('ideas-r2-preclaimed@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(ideasReply([taskIdea('Already claimed elsewhere')]))
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)

    // Simulate the racing winner: claim lands first, links still null.
    const row = await AssistantIdea.findOrFail(created[0].id)
    row.merge({ status: 'started' })
    await row.save()

    await assert.rejects(
      () => ideas.startIdea(actorFor(user), created[0].id),
      InvalidIdeaRequestException
    )
    assert.lengthOf(await Task.query().where('user_id', user.id), 0)
  })

  test('creation failure reverts the claim to its prior status (K054-R2)', async ({ assert }) => {
    const user = await createUser('ideas-r2-revert@test.local')
    const idea = await AssistantIdea.create({
      userId: user.id,
      category: 'work',
      title: 'Ghost tool idea',
      body: 'Stored directly to bypass generation-time checks.',
      proposedAction: {
        kind: 'task',
        draft: {
          steps: [{ kind: 'tool', toolName: 'ghost_tool', title: 'Boo' }],
        },
      },
      status: 'suggested',
      snoozedUntil: null,
      startedTaskId: null,
      startedGoalId: null,
      dedupeHash: ideaDedupeHash('Ghost tool idea', 'task'),
      expiresAt: DateTime.now().plus({ days: 14 }),
    })
    const ideas = await makeIdeasService(new FakeGateway())

    await assert.rejects(() => ideas.startIdea(actorFor(user), idea.id), InvalidTaskPlanException)
    const fresh = await AssistantIdea.findOrFail(idea.id)
    assert.equal(fresh.status, 'suggested')
    assert.isNull(fresh.startedTaskId)
    assert.lengthOf(await Task.query().where('user_id', user.id), 0)
  })

  test('email-send draft still requires approval: task parks waiting_input, nothing sends (P012 AC10)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-email@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(
      ideasReply([
        {
          category: 'work',
          title: 'Send the weekly update email',
          body: 'Your team awaits the Friday update.',
          action: {
            kind: 'task',
            draft: {
              steps: [
                { kind: 'model', title: 'Draft the update' },
                {
                  kind: 'tool',
                  toolName: 'send_email',
                  title: 'Send the update',
                  input: { to: 'team@example.com' },
                },
              ],
            },
          },
        },
      ])
    )
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)

    const started = await ideas.startIdea(actorFor(user), created[0].id)
    const task = await Task.findOrFail(started.startedTaskId!)
    // Sensitive step → plan review parks it; execution (and any send)
    // can only happen later through K052/K040 approval paths.
    assert.equal(task.status, 'waiting_input')
    const steps = await TaskStep.query().where('task_id', task.id).orderBy('seq', 'asc')
    assert.lengthOf(steps, 2)
    assert.isTrue(steps[1].sensitive)
    assert.equal(steps[1].status, 'pending')
  })

  test('dismissed and near-duplicate proposals do not reappear (dedupe_hash + negative memory)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-dedupe@test.local')
    const gateway = new FakeGateway()
    const ideas = await makeIdeasService(gateway)

    gateway.replies.push(ideasReply([taskIdea('Prepare the weekly summary')]))
    const first = await ideas.generateForUser(user.id)
    assert.lengthOf(first.created, 1)

    // Same normalized title while still open → dropped.
    gateway.replies.push(ideasReply([taskIdea('  prepare THE weekly summary. ')]))
    const dupOpen = await ideas.generateForUser(user.id)
    assert.lengthOf(dupOpen.created, 0)

    await ideas.dismissIdea(actorFor(user), first.created[0].id)

    // Same proposal after dismissal → still dropped (negative memory).
    gateway.replies.push(ideasReply([taskIdea('Prepare the weekly summary')]))
    const dupDismissed = await ideas.generateForUser(user.id)
    assert.lengthOf(dupDismissed.created, 0)
    assert.lengthOf(await AssistantIdea.query().where('user_id', user.id), 1)

    // The dismissed title reached the model as negative context.
    const lastBundle = JSON.stringify(gateway.inputs[gateway.inputs.length - 1].messages)
    assert.include(lastBundle, 'Prepare the weekly summary')
  })

  test('snoozed ideas reappear after snoozed_until; expired ideas sweep out', async ({
    assert,
  }) => {
    const user = await createUser('ideas-snooze@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(ideasReply([taskIdea('Book the venue tour')]))
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(user.id)

    const snoozed = await ideas.snoozeIdea(actorFor(user), created[0].id, 'tomorrow')
    assert.equal(snoozed.status, 'snoozed')
    assert.isNotNull(snoozed.snoozedUntil)
    assert.lengthOf(await ideas.listOpenForUser(user.id), 0)

    // Time passes: backdate the snooze and it reappears as suggested.
    snoozed.merge({ snoozedUntil: DateTime.now().minus({ minutes: 1 }) })
    await snoozed.save()
    const open = await ideas.listOpenForUser(user.id)
    assert.lengthOf(open, 1)
    assert.equal(open[0].status, 'suggested')

    // Expiry: an overdue open idea sweeps to expired and leaves the list.
    open[0].merge({ expiresAt: DateTime.now().minus({ days: 1 }) })
    await open[0].save()
    assert.lengthOf(await ideas.listOpenForUser(user.id), 0)
    const fresh = await AssistantIdea.findOrFail(open[0].id)
    assert.equal(fresh.status, 'expired')
    await assert.rejects(
      () => ideas.startIdea(actorFor(user), fresh.id),
      InvalidIdeaRequestException
    )
  })

  test('zero suggestions and malformed output are silent, valid outcomes', async ({ assert }) => {
    const user = await createUser('ideas-zero@test.local')
    const gateway = new FakeGateway()
    const ideas = await makeIdeasService(gateway)

    gateway.replies.push('{"ideas":[]}')
    const empty = await ideas.generateForUser(user.id)
    assert.lengthOf(empty.created, 0)

    gateway.replies.push('not json at all')
    const malformed = await ideas.generateForUser(user.id)
    assert.lengthOf(malformed.created, 0)

    assert.lengthOf(await AssistantIdea.query().where('user_id', user.id), 0)
    assert.lengthOf(
      await ActivityLog.query().where('user_id', user.id).where('action', 'idea.suggested'),
      0
    )
  })

  test('generation rejects drafts K052 would refuse: unknown tool, hallucinated goalId, bad reportEvery (K054-R1)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-r1@test.local')
    const goals = await app.container.make(GoalService)
    const realGoal = await goals.createGoal(actorFor(user), {
      categoryKey: 'health',
      title: 'Run a 10k',
    })
    const gateway = new FakeGateway()
    gateway.replies.push(
      ideasReply([
        {
          category: 'work',
          title: 'Unknown tool idea',
          body: 'Uses a tool that does not exist.',
          action: {
            kind: 'task',
            draft: {
              steps: [{ kind: 'tool', toolName: 'launch_missiles', title: 'Launch' }],
            },
          },
        },
        {
          category: 'health',
          title: 'Hallucinated goal idea',
          body: 'Links a goal that is not in the bundle.',
          action: {
            kind: 'task',
            draft: {
              goalId: '11111111-1111-7111-8111-111111111199',
              steps: [{ kind: 'model', title: 'Plan around it' }],
            },
          },
        },
        {
          category: 'health',
          title: 'Weekly interval goal',
          body: 'Interval the goal service refuses.',
          action: {
            kind: 'goal',
            draft: { title: 'Meditate', categoryKey: 'health', reportEvery: 'weekly' },
          },
        },
        {
          category: 'work',
          title: 'Grounded valid idea',
          body: 'Known tool, real goal.',
          action: {
            kind: 'task',
            draft: {
              goalId: realGoal.id,
              steps: [{ kind: 'tool', toolName: 'read_inbox', title: 'Read the inbox' }],
            },
          },
        },
      ])
    )
    const ideas = await makeIdeasService(gateway)

    const result = await ideas.generateForUser(user.id)
    assert.lengthOf(result.created, 1)
    assert.equal(result.created[0].title, 'Grounded valid idea')
    assert.equal(result.rejected, 3)

    // The bundle grounded the valid choices: goal ids + tool names.
    const bundleText = JSON.stringify(gateway.inputs[0].messages)
    assert.include(bundleText, realGoal.id)
    assert.include(bundleText, 'read_inbox')
    assert.include(bundleText, 'send_email')
  })

  test('at most three ideas per run; reminder/connect and invalid candidates rejected', async ({
    assert,
  }) => {
    const user = await createUser('ideas-cap@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(
      ideasReply([
        taskIdea('Idea one'),
        taskIdea('Idea two'),
        {
          category: 'health',
          title: 'Remind me tomorrow',
          body: 'A nudge.',
          action: { kind: 'reminder', draft: { title: 'Stretch' } },
        },
        {
          category: 'work',
          title: 'Connect your inbox',
          body: 'Link it.',
          action: { kind: 'connect', draft: { connectorKey: 'gmail' } },
        },
        {
          category: 'finance',
          title: 'Bad category goal',
          body: 'Nope.',
          action: { kind: 'goal', draft: { title: 'X', categoryKey: 'missing-key' } },
        },
        taskIdea('Idea three'),
        taskIdea('Idea four overflow'),
      ])
    )
    const ideas = await makeIdeasService(gateway)
    const result = await ideas.generateForUser(user.id)
    assert.lengthOf(result.created, 3)
    assert.deepEqual(
      result.created.map((idea) => idea.title),
      ['Idea one', 'Idea two', 'Idea three']
    )
  })

  test('manual refresh is rate-limited to once per hour per user', async ({ assert }) => {
    const user = await createUser('ideas-refresh@test.local')
    const gateway = new FakeGateway()
    const ideas = await makeIdeasService(gateway)
    interface QueuedJobLike {
      name: string
      data: unknown
      remove(): Promise<void>
    }
    interface TestQueue {
      getQueue(name: string): { getJobs(types: string[]): Promise<QueuedJobLike[]> }
    }
    const queue = (await app.container.make('queue')) as unknown as TestQueue
    const myQueuedJobs = async (): Promise<QueuedJobLike[]> => {
      const queued = await queue
        .getQueue('background')
        .getJobs(['waiting', 'delayed', 'prioritized'])
      return queued.filter((job) => {
        if (job.name !== 'ideas.generate_for_user') {
          return false
        }
        const data = job.data
        if (typeof data !== 'object' || data === null || !('data' in data)) {
          return false
        }
        const payload = data.data
        if (typeof payload !== 'object' || payload === null || !('userId' in payload)) {
          return false
        }
        return payload.userId === user.id
      })
    }

    try {
      await ideas.requestRefresh(actorFor(user))
      assert.lengthOf(await myQueuedJobs(), 1)

      await assert.rejects(
        () => ideas.requestRefresh(actorFor(user)),
        IdeasRefreshRateLimitedException
      )
      assert.lengthOf(await myQueuedJobs(), 1)
    } finally {
      for (const job of await myQueuedJobs().catch(() => [] as QueuedJobLike[])) {
        await job.remove().catch(() => {})
      }
    }
  })

  test('refresh dedupes by deterministic per-hour job id; enqueue failure consumes no cap (K054-R4)', async ({
    assert,
  }) => {
    const user = await createUser('ideas-r4@test.local')
    const ideas = await makeIdeasService(new FakeGateway())
    const queue = await app.container.make('queue')
    const background = queue.getQueue('background')
    const originalEnqueue = queue.enqueue.bind(queue)

    try {
      // Enqueue failure: nothing recorded, cap untouched.
      queue.enqueue = async () => {
        throw new Error('redis down')
      }
      await assert.rejects(() => ideas.requestRefresh(actorFor(user)))
      queue.enqueue = originalEnqueue
      assert.lengthOf(
        await ActivityLog.query()
          .where('user_id', user.id)
          .where('action', 'idea.refresh_requested'),
        0
      )

      // Two refreshes in the same hour: one deterministic job.
      await ideas.requestRefresh(actorFor(user))
      const job = await background.getJob(ideasRefreshJobId(user.id))
      assert.isNotNull(job)
      await assert.rejects(
        () => ideas.requestRefresh(actorFor(user)),
        IdeasRefreshRateLimitedException
      )
      const queued = await background.getJobs(['waiting', 'delayed', 'prioritized'])
      const mine = queued.filter((candidate) => candidate.id === ideasRefreshJobId(user.id))
      assert.lengthOf(mine, 1)
    } finally {
      queue.enqueue = originalEnqueue
      const job = await background.getJob(ideasRefreshJobId(user.id)).catch(() => null)
      await job?.remove().catch(() => {})
    }
  })

  test('another user cannot see or touch these ideas (isolation)', async ({ assert }) => {
    const owner = await createUser('ideas-owner@test.local')
    const stranger = await createUser('ideas-stranger@test.local')
    const gateway = new FakeGateway()
    gateway.replies.push(ideasReply([taskIdea('Private suggestion')]))
    const ideas = await makeIdeasService(gateway)
    const { created } = await ideas.generateForUser(owner.id)

    assert.lengthOf(await ideas.listOpenForUser(stranger.id), 0)
    await assert.rejects(() => ideas.getForUser(stranger.id, created[0].id), IdeaNotFoundException)
    await assert.rejects(
      () => ideas.startIdea(actorFor(stranger), created[0].id),
      IdeaNotFoundException
    )
    await assert.rejects(
      () => ideas.dismissIdea(actorFor(stranger), created[0].id),
      IdeaNotFoundException
    )
  })
})

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

test.group('Assistant ideas dashboard (K054)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('page lists open ideas with kind and badge count prop; start/dismiss/snooze round-trip', async ({
    assert,
    client,
  }) => {
    const user = await createUser('ideas-page@test.local')
    const idea = await AssistantIdea.create({
      userId: user.id,
      category: 'health',
      title: 'Stretch every morning',
      body: 'A short routine fits your schedule.',
      proposedAction: {
        kind: 'task',
        draft: { steps: [{ kind: 'model', title: 'Write the routine' }] },
      },
      status: 'suggested',
      snoozedUntil: null,
      startedTaskId: null,
      startedGoalId: null,
      dedupeHash: ideaDedupeHash('Stretch every morning', 'task'),
      expiresAt: DateTime.now().plus({ days: 14 }),
    })
    const session = await authSessionFor(user)

    const page = await client.get('/tasks/ideas').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('tasks/ideas')
    const props = page.inertiaProps.ideas as Array<Record<string, unknown>>
    assert.lengthOf(props, 1)
    assert.equal(props[0].title, 'Stretch every morning')
    assert.equal(props[0].kind, 'task')
    assert.equal(page.inertiaProps.ideasCount, 1)

    // Snooze with an invalid choice refuses validation (redirects
    // back with errors, Inertia-style) and changes nothing.
    const invalid = await client
      .post(`/tasks/ideas/${idea.id}/snooze`)
      .withSession(session)
      .form({ choice: 'someday' })
      .withCsrfToken()
      .redirects(0)
    invalid.assertStatus(302)
    const untouched = await AssistantIdea.findOrFail(idea.id)
    assert.equal(untouched.status, 'suggested')
    assert.isNull(untouched.snoozedUntil)

    const snoozed = await client
      .post(`/tasks/ideas/${idea.id}/snooze`)
      .withSession(session)
      .form({ choice: 'week' })
      .withCsrfToken()
      .redirects(0)
    snoozed.assertStatus(302)
    const snoozedRow = await AssistantIdea.findOrFail(idea.id)
    assert.equal(snoozedRow.status, 'snoozed')
    assert.isTrue(snoozedRow.snoozedUntil!.diffNow().toMillis() > 6 * 24 * 60 * 60 * 1000)

    const started = await client
      .post(`/tasks/ideas/${idea.id}/start`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    started.assertStatus(302)
    const startedRow = await AssistantIdea.findOrFail(idea.id)
    assert.equal(startedRow.status, 'started')
    assert.isNotNull(startedRow.startedTaskId)
    const task = await Task.findOrFail(startedRow.startedTaskId!)
    assert.equal(task.title, 'Stretch every morning')
  })

  test('expired idea start redirects back (typed refusal, no error page); snoozing a started idea likewise (K054-R3)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('ideas-r3@test.local')
    const session = await authSessionFor(user)

    const expired = await AssistantIdea.create({
      userId: user.id,
      category: 'work',
      title: 'Stale idea',
      body: 'Too late.',
      proposedAction: { kind: 'task', draft: { steps: [{ kind: 'model', title: 'Step' }] } },
      status: 'suggested',
      snoozedUntil: null,
      startedTaskId: null,
      startedGoalId: null,
      dedupeHash: ideaDedupeHash('Stale idea', 'task'),
      expiresAt: DateTime.now().minus({ days: 1 }),
    })
    const startResponse = await client
      .post(`/tasks/ideas/${expired.id}/start`)
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    startResponse.assertStatus(302)
    const expiredRow = await AssistantIdea.findOrFail(expired.id)
    assert.equal(expiredRow.status, 'expired')
    assert.lengthOf(await Task.query().where('user_id', user.id), 0)

    const started = await AssistantIdea.create({
      userId: user.id,
      category: 'work',
      title: 'Handled idea',
      body: 'Already started.',
      proposedAction: { kind: 'task', draft: { steps: [{ kind: 'model', title: 'Step' }] } },
      status: 'started',
      snoozedUntil: null,
      startedTaskId: null,
      startedGoalId: null,
      dedupeHash: ideaDedupeHash('Handled idea', 'task'),
      expiresAt: DateTime.now().plus({ days: 14 }),
    })
    const snoozeResponse = await client
      .post(`/tasks/ideas/${started.id}/snooze`)
      .withSession(session)
      .form({ choice: 'week' })
      .withCsrfToken()
      .redirects(0)
    snoozeResponse.assertStatus(302)
    const startedRow = await AssistantIdea.findOrFail(started.id)
    assert.equal(startedRow.status, 'started')
    assert.isNull(startedRow.snoozedUntil)
  })

  test('foreign idea start over HTTP 404s', async ({ assert, client }) => {
    const owner = await createUser('ideas-http-owner@test.local')
    const stranger = await createUser('ideas-http-stranger@test.local')
    const idea = await AssistantIdea.create({
      userId: owner.id,
      category: 'work',
      title: 'Owner-only idea',
      body: 'Hands off.',
      proposedAction: { kind: 'task', draft: { steps: [{ kind: 'model', title: 'Step' }] } },
      status: 'suggested',
      snoozedUntil: null,
      startedTaskId: null,
      startedGoalId: null,
      dedupeHash: ideaDedupeHash('Owner-only idea', 'task'),
      expiresAt: DateTime.now().plus({ days: 14 }),
    })

    const response = await client
      .post(`/tasks/ideas/${idea.id}/start`)
      .withSession(await authSessionFor(stranger))
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(404)
    const listed = await AssistantIdea.query().where('user_id', stranger.id)
    assert.lengthOf(listed, 0)
  })
})
