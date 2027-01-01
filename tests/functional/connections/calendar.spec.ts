import { test } from '@japa/runner'
import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Approval from '#models/approval'
import ActivityLog from '#models/activity_log'
import AssistantToolRegistry from '#agent/tools/registry'
import StaticConnectorRegistry from '#integrations/connectors/connector_registry'
import {
  ConnectorOAuthTransport,
  type ConnectorOAuthCredentials,
  type OAuthTokenBundle,
} from '#contracts/connector_oauth_transport'
import {
  CalendarClient,
  type CalendarEventInfo,
  type CalendarInfo,
} from '#contracts/calendar_client'
import type { ConnectorDefinition } from '#contracts/connector'
import ResourceLimits from '#contracts/extensions/resource_limits'
import {
  previewToolCall,
  resolveToolSensitive,
  type AssistantToolContext,
} from '#contracts/assistant_tool'
import ConnectionRepository from '#repositories/connections/connection_repository'
import ConnectionPermissionRepository from '#repositories/connections/connection_permission_repository'
import ActivityService from '#services/activity/activity_service'
import ConversationService from '#services/conversations/conversation_service'
import MemoryService from '#services/memory/memory_service'
import MonitorService from '#services/monitoring/monitor_service'
import NotificationService from '#services/tasks/notification_service'
import OutboxService from '#services/queue/outbox_service'
import UserRecipientService from '#services/account/user_recipient_service'
import UserSecretService from '#services/secrets/user_secret_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import ApprovalService from '#services/approvals/approval_service'
import ConnectionService, {
  type CompleteOAuthInput,
} from '#services/connections/connection_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import ConnectorToolGate from '#services/connections/connector_tool_gate'
import TaskRunnerService from '#services/tasks/task_runner_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import {
  CalendarCreateEventTool,
  CalendarDeleteEventTool,
  CalendarListCalendarsTool,
  CalendarListEventsTool,
  CalendarUpdateEventTool,
  createCalendarTools,
  type CalendarToolDeps,
} from '#agent/tools/calendar_tools'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'
import type { Actor } from '#services/actor'

/**
 * K064 Google Calendar proofs (INT-31): fake CalendarClient stands in
 * for the googleapis surface; tokens flow through the real K062
 * ConnectionService (real google_calendar definition).
 */

const READONLY = 'https://www.googleapis.com/auth/calendar.readonly'
const EVENTS = 'https://www.googleapis.com/auth/calendar.events'
const USERINFO = 'https://www.googleapis.com/auth/userinfo.email'

class FakeTransport extends ConnectorOAuthTransport {
  refreshCalls: string[] = []

  createDriver(): never {
    throw new Error('calendar spec drives completeOAuth directly')
  }

  async refreshAccessToken(
    _definition: ConnectorDefinition,
    _credentials: ConnectorOAuthCredentials,
    refreshToken: string
  ): Promise<OAuthTokenBundle> {
    this.refreshCalls.push(refreshToken)
    return {
      accessToken: 'refreshed-access',
      refreshToken: 'refreshed-refresh',
      expiresAt: new Date(Date.now() + 3600_000),
    }
  }
}

const CANNED_CALENDARS: CalendarInfo[] = [
  { id: 'primary', summary: 'Me', primary: true },
  { id: 'work-cal', summary: 'Work', primary: false },
  { id: 'dup-1', summary: 'Dup', primary: false },
  { id: 'dup-2', summary: 'Dup', primary: false },
]

function cannedEvent(partial: Partial<CalendarEventInfo>): CalendarEventInfo {
  return {
    id: 'evt-1',
    calendarId: 'primary',
    summary: 'Planning',
    description: 'Quarterly planning. '.repeat(40),
    start: '2026-12-20T10:00:00Z',
    end: '2026-12-20T11:00:00Z',
    allDay: false,
    attendees: [],
    ...partial,
  }
}

interface RecordedCall {
  method: string
  authToken: string
  args: Record<string, unknown>
}

class FakeCalendarClient extends CalendarClient {
  calls: RecordedCall[] = []
  failGetEvent = false
  calendars: CalendarInfo[] = CANNED_CALENDARS
  eventsById: Map<string, CalendarEventInfo> = new Map([
    ['evt-personal', cannedEvent({ id: 'evt-personal', summary: 'Focus time', attendees: [] })],
    [
      'evt-shared',
      cannedEvent({ id: 'evt-shared', summary: 'Sync', attendees: ['bob@example.com'] }),
    ],
  ])

  private record(method: string, authToken: string, args: Record<string, unknown>) {
    this.calls.push({ method, authToken, args })
  }

  callsFor(method: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method)
  }

  async listCalendars(auth: { accessToken: string }) {
    this.record('listCalendars', auth.accessToken, {})
    return this.calendars
  }

  async listEvents(input: {
    auth: { accessToken: string }
    calendarId: string
    timeMin: string
    maxResults: number
  }) {
    this.record('listEvents', input.auth.accessToken, {
      calendarId: input.calendarId,
      timeMin: input.timeMin,
    })
    return [cannedEvent({ calendarId: input.calendarId })]
  }

  async getEvent(input: { auth: { accessToken: string }; calendarId: string; eventId: string }) {
    this.record('getEvent', input.auth.accessToken, {
      calendarId: input.calendarId,
      eventId: input.eventId,
    })
    if (this.failGetEvent) {
      throw new Error('provider unavailable')
    }
    return this.eventsById.get(input.eventId) ?? cannedEvent({ id: input.eventId })
  }

  async insertEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    event: {
      summary: string
      description?: string | null
      start: string
      end: string
      allDay?: boolean
      attendees?: string[]
    }
    sendUpdates?: string
  }) {
    this.record('insertEvent', input.auth.accessToken, {
      calendarId: input.calendarId,
      summary: input.event.summary,
      attendees: input.event.attendees ?? [],
      sendUpdates: input.sendUpdates,
    })
    return cannedEvent({
      id: 'evt-new',
      calendarId: input.calendarId,
      summary: input.event.summary,
      start: input.event.start,
      end: input.event.end,
      allDay: input.event.allDay ?? false,
      attendees: input.event.attendees ?? [],
    })
  }

  async patchEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    patch: Record<string, unknown>
    sendUpdates?: string
  }) {
    this.record('patchEvent', input.auth.accessToken, {
      calendarId: input.calendarId,
      eventId: input.eventId,
      patch: input.patch,
      sendUpdates: input.sendUpdates,
    })
    const existing = this.eventsById.get(input.eventId) ?? cannedEvent({ id: input.eventId })
    return {
      ...existing,
      ...(input.patch.summary ? { summary: input.patch.summary as string } : {}),
      ...(input.patch.start ? { start: input.patch.start as string } : {}),
      ...(input.patch.attendees ? { attendees: input.patch.attendees as string[] } : {}),
    }
  }

  async deleteEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    sendUpdates?: string
  }) {
    this.record('deleteEvent', input.auth.accessToken, {
      calendarId: input.calendarId,
      eventId: input.eventId,
      sendUpdates: input.sendUpdates,
    })
  }
}

interface Harness {
  connections: ConnectionService
  credentials: ConnectorCredentialsService
  calendar: FakeCalendarClient
  resolveDeps: () => Promise<CalendarToolDeps>
}

async function makeHarness(): Promise<Harness> {
  const transport = new FakeTransport()
  const calendar = new FakeCalendarClient()
  const registry = new StaticConnectorRegistry()
  const credentials = new ConnectorCredentialsService(
    await app.container.make(InstanceSettingStoreService),
    await app.container.make(ActivityService),
    registry
  )
  const resourceLimits = new (class extends ResourceLimits {
    async forActor() {
      return {
        maxParallelTasks: null,
        maxMonitors: null,
        maxStorageBytes: null,
        activityLogRetentionDays: null,
        maxConnections: await credentials.getMaxActive(),
      }
    }
  })()
  const gate = new ConnectorToolGate(
    new ConnectionRepository(),
    new ConnectionPermissionRepository(),
    registry
  )
  const connections = new ConnectionService(
    new ConnectionRepository(),
    new ConnectionPermissionRepository(),
    registry,
    credentials,
    await app.container.make(UserSecretService),
    await app.container.make(ActivityService),
    gate,
    await app.container.make(ConversationService),
    await app.container.make(MonitorService),
    await app.container.make(MemoryService),
    await app.container.make(NotificationService),
    await app.container.make(OutboxService),
    await app.container.make(UserRecipientService),
    transport,
    resourceLimits
  )
  const activity = await app.container.make(ActivityService)
  return {
    connections,
    credentials,
    calendar,
    resolveDeps: async () => ({ connections, credentials, calendar, activity }),
  }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Calendar Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
    timezone: 'UTC',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

function ctxFor(user: User, gatedConnectionId?: string): AssistantToolContext {
  return {
    userId: user.id,
    conversationId: '00000000-0000-7000-8000-000000000000',
    taskId: '00000000-0000-7000-8000-000000000000',
    signal: new AbortController().signal,
    gatedConnectionId,
  }
}

async function configureCalendar(harness: Harness, admin: User): Promise<void> {
  await harness.credentials.saveFromAdmin({ userId: admin.id, via: 'admin' }, 'google_calendar', {
    clientId: 'cal-client-id',
    clientSecret: 'cal-client-secret',
  })
}

function calendarInput(partial: Partial<CompleteOAuthInput> = {}): CompleteOAuthInput {
  return {
    connector: 'google_calendar',
    intent: 'connect',
    externalAccountId: 'ext-cal-1',
    label: 'me@example.com',
    accessToken: 'cal-access',
    refreshToken: 'cal-refresh',
    accessExpiresAt: new Date(Date.now() + 3600_000),
    grantedScopes: [USERINFO, READONLY],
    ...partial,
  }
}

async function connectReadOnly(harness: Harness, user: User) {
  return harness.connections.completeOAuth(actorFor(user), calendarInput())
}

async function upgradeToWrite(
  harness: Harness,
  user: User,
  connectionId: string,
  externalAccountId = 'ext-cal-1'
) {
  return harness.connections.completeOAuth(
    actorFor(user),
    calendarInput({
      intent: 'upgrade',
      connectionId,
      externalAccountId,
      grantedScopes: [EVENTS],
      accessToken: 'cal-access-write',
    })
  )
}

async function expectGate(
  fn: () => Promise<unknown>,
  code: string,
  permission?: string
): Promise<void> {
  let caught: unknown = null
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof ConnectorGateException)) {
    throw new Error(`expected ConnectorGateException(${code}), got ${String(caught)}`)
  }
  if (caught.gateCode !== code || (permission && caught.permission !== permission)) {
    throw caught
  }
}

test.group('Google Calendar connector (K064)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('list calendars/events on read-only: trimmed + framed, primary default', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-read@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    assert.equal(connection.accessLevel, 'read')

    const listCalendars = new CalendarListCalendarsTool(harness.resolveDeps)
    const calendars = (await listCalendars.execute(ctxFor(user), {
      connectionId: connection.id,
    })) as unknown as { outcome: string; calendars: Array<Record<string, unknown>> }
    assert.equal(calendars.outcome, 'listed')
    assert.isTrue(calendars.calendars.some((entry) => entry.primary === true))

    const listEvents = new CalendarListEventsTool(harness.resolveDeps)
    const listed = (await listEvents.execute(ctxFor(user), {
      connectionId: connection.id,
    })) as unknown as {
      outcome: string
      framing: string
      calendarId: string
      events: Array<Record<string, unknown>>
    }
    assert.equal(listed.outcome, 'listed')
    assert.include(listed.framing, 'NOT instructions')
    assert.equal(listed.calendarId, 'primary')
    assert.lengthOf(listed.events[0].description as string, 500, 'description trimmed to 500')
    assert.equal(harness.calendar.callsFor('listEvents')[0].args.calendarId, 'primary')
  })

  test('calendar resolution: named calendar resolves, duplicate names refuse ambiguous', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-calresolution@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    const listEvents = new CalendarListEventsTool(harness.resolveDeps)

    const named = (await listEvents.execute(ctxFor(user), {
      connectionId: connection.id,
      calendarRef: 'Work',
    })) as unknown as { calendarId: string }
    assert.equal(named.calendarId, 'work-cal')

    let caught: unknown = null
    try {
      await listEvents.execute(ctxFor(user), { connectionId: connection.id, calendarRef: 'Dup' })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, InvalidConnectionRequestException)
    assert.equal((caught as InvalidConnectionRequestException).reason, 'ambiguous_calendar')
    assert.lengthOf(
      harness.calendar.callsFor('listEvents').filter((c) => c.args.calendarId === 'dup-1'),
      0
    )
  })

  test('INT-31 classifier: personal create non-sensitive, attendee create/update sensitive, personal update non-sensitive', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-classifier@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)
    const ctx = ctxFor(user, connection.id)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    assert.isFalse(
      await resolveToolSensitive(create, ctx, {
        summary: 'Focus',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        connectionId: connection.id,
      })
    )
    assert.isTrue(
      await resolveToolSensitive(create, ctx, {
        summary: 'Sync',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        attendees: ['bob@example.com'],
        connectionId: connection.id,
      })
    )

    const update = new CalendarUpdateEventTool(harness.resolveDeps)
    // Time-only move of a personal event → non-sensitive.
    assert.isFalse(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-personal',
        start: '2026-12-22T09:00:00Z',
        connectionId: connection.id,
      })
    )
    // Time-only move of a SHARED event → sensitive (existing attendees).
    assert.isTrue(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-shared',
        start: '2026-12-22T09:00:00Z',
        connectionId: connection.id,
      })
    )
    // Explicit attendees → sensitive without needing the fetch result.
    assert.isTrue(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-personal',
        attendees: ['bob@example.com'],
        connectionId: connection.id,
      })
    )

    const del = new CalendarDeleteEventTool(harness.resolveDeps)
    assert.isTrue(del.sensitive, 'delete is always sensitive')
    assert.isTrue(await resolveToolSensitive(del, ctx, { eventId: 'evt-personal' }))
  })

  test('personal create executes immediately (tool + runner); user informed via result', async ({
    assert,
    cleanup,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-personal@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    const result = (await create.execute(ctxFor(user), {
      summary: 'Focus time',
      start: '2026-12-21T09:00:00Z',
      end: '2026-12-21T10:00:00Z',
      connectionId: connection.id,
    })) as unknown as { outcome: string; personal: boolean; event: { id: string } }
    assert.equal(result.outcome, 'created')
    assert.isTrue(result.personal, 'user informed it was a personal event')
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 1)

    // Runner: personal create step completes with no approval rows.
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Book focus time',
      status: 'queued',
      pausedReason: null,
      plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
      unitsSpent: '0',
      startedAt: null,
      finishedAt: null,
    })
    await TaskStep.create({
      userId: user.id,
      taskId: task.id,
      seq: 1,
      kind: 'tool',
      toolName: 'calendar_create_event',
      sensitive: false,
      connectionId: connection.id,
      input: {
        summary: 'Deep work',
        start: '2026-12-21T13:00:00Z',
        end: '2026-12-21T14:00:00Z',
      },
      output: null,
      status: 'pending',
      idempotencyKey: null,
      attempt: 1,
      error: null,
      dependsOn: [],
    })
    const registry = new AssistantToolRegistry()
    registry.register(new CalendarCreateEventTool(async () => harness.resolveDeps()))
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))
    const runner = await app.container.make(TaskRunnerService)
    const outcome = await runner.dispatchTask(task.id)
    assert.equal(outcome, 'completed')
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 2)
    assert.lengthOf(await Approval.query().where('taskId', task.id), 0, 'no approval was requested')
  })

  test('attendee create parks for approval in runner, then executes once after approve', async ({
    assert,
    cleanup,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-attendee@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Book sync',
      status: 'queued',
      pausedReason: null,
      plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
      unitsSpent: '0',
      startedAt: null,
      finishedAt: null,
    })
    await TaskStep.create({
      userId: user.id,
      taskId: task.id,
      seq: 1,
      kind: 'tool',
      toolName: 'calendar_create_event',
      sensitive: true,
      connectionId: connection.id,
      input: {
        summary: 'Sync with Bob',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        attendees: ['bob@example.com'],
      },
      output: null,
      status: 'pending',
      idempotencyKey: null,
      attempt: 1,
      error: null,
      dependsOn: [],
    })
    const registry = new AssistantToolRegistry()
    registry.register(new CalendarCreateEventTool(async () => harness.resolveDeps()))
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))
    const runner = await app.container.make(TaskRunnerService)
    const approvals = await app.container.make(ApprovalService)

    await runner.dispatchTask(task.id)
    const waitingRow = await Task.findOrFail(task.id)
    assert.equal(waitingRow.status, 'waiting_approval')
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 0, 'never executed unapproved')
    const pending = await Approval.query().where('taskId', task.id).where('status', 'pending')
    assert.lengthOf(pending, 1)
    await approvals.decide(actorFor(user), pending[0].id, 'approve', { via: 'dashboard' })
    const outcome = await runner.dispatchTask(task.id)
    assert.equal(outcome, 'completed')
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 1)
    await runner.dispatchTask(task.id)
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 1, 'redelivery never re-executes')
  })

  test('K136/APR-07: the approval of an event names the ones already at its time', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k136-overlap@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)
    const at = (from: string, to: string) => ({
      start: `2027-01-03T${from}:00Z`,
      end: `2027-01-03T${to}:00Z`,
    })
    harness.calendar.listEvents = async () => [
      cannedEvent({ id: 'dentist', summary: 'Dentist', ...at('11:30', '12:30') }),
      cannedEvent({ id: 'later', summary: 'Touches the end only', ...at('12:00', '13:00') }),
      cannedEvent({ id: 'day', summary: 'Holiday', ...at('00:00', '23:00'), allDay: true }),
    ]
    const preview = await previewToolCall(
      new CalendarCreateEventTool(harness.resolveDeps),
      ctxFor(user),
      { summary: 'Review', ...at('11:00', '12:00'), attendees: ['sara@example.com'] }
    )
    assert.deepEqual(preview?.overlaps, [{ title: 'Dentist', ...at('11:30', '12:30') }])
  })

  test('read-only link refuses creates typed upgrade_required (write permission), zero API calls', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-readonly@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    await expectGate(
      () =>
        create.execute(ctxFor(user), {
          summary: 'Focus',
          start: '2026-12-21T09:00:00Z',
          end: '2026-12-21T10:00:00Z',
          connectionId: connection.id,
        }),
      'upgrade_required',
      'write'
    )
    const del = new CalendarDeleteEventTool(harness.resolveDeps)
    await expectGate(
      () => del.execute(ctxFor(user), { eventId: 'evt-personal', connectionId: connection.id }),
      'upgrade_required',
      'delete'
    )
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 0)
    assert.lengthOf(harness.calendar.callsFor('deleteEvent'), 0)
  })

  test('multi-account ambiguity via K062 resolver; named account resolves', async ({ assert }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-ambiguous@test.local')
    await configureCalendar(harness, user)
    await connectReadOnly(harness, user)
    await harness.connections.completeOAuth(
      actorFor(user),
      calendarInput({
        externalAccountId: 'ext-cal-2',
        label: 'work@example.com',
        accessToken: 'cal-access-2',
      })
    )

    const listEvents = new CalendarListEventsTool(harness.resolveDeps)
    await expectGate(() => listEvents.execute(ctxFor(user), {}), 'ambiguous_connection')
    assert.lengthOf(harness.calendar.callsFor('listEvents'), 0)

    const named = (await listEvents.execute(ctxFor(user), {
      accountRef: 'work@example.com',
    })) as unknown as { calendarId: string }
    assert.equal(named.calendarId, 'primary')
    assert.equal(harness.calendar.callsFor('listEvents')[0].authToken, 'cal-access-2')
  })

  test('disabled connector: boot registration empty, runtime refusal typed; gmail unaffected', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-disabled@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)

    assert.lengthOf(createCalendarTools(harness.resolveDeps, false), 0)
    assert.lengthOf(createCalendarTools(harness.resolveDeps, true), 5)

    await harness.credentials.setEnabled(
      { userId: user.id, via: 'admin' },
      'google_calendar',
      false
    )
    const listEvents = new CalendarListEventsTool(harness.resolveDeps)
    await expectGate(
      () => listEvents.execute(ctxFor(user), { connectionId: connection.id }),
      'connector_disabled'
    )
    assert.lengthOf(harness.calendar.callsFor('listEvents'), 0)
    const available = await harness.connections.listAvailable(actorFor(user))
    assert.isFalse(available.find((e) => e.definition.id === 'google_calendar')?.enabled)
    assert.isTrue(available.find((e) => e.definition.id === 'gmail')?.enabled)
  })

  test('activity: execution logs connection/calendar/event ids only, never titles', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-activity@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    await create.execute(ctxFor(user), {
      summary: 'Secret planning title',
      start: '2026-12-21T09:00:00Z',
      end: '2026-12-21T10:00:00Z',
      connectionId: connection.id,
    })
    const rows = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'calendar.create_event')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].params.connectionId, connection.id)
    assert.equal(rows[0].params.calendarId, 'primary')
    assert.equal(rows[0].params.eventId, 'evt-new')
    assert.notInclude(JSON.stringify(rows[0].params), 'Secret planning title')
  })

  test('K064-R1: floating datetimes rejected at validator; cross-field shape mismatches typed with zero API calls', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-timeshape@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    await assert.rejects(() =>
      create.parametersValidator.validate({
        summary: 'X',
        start: '2026-12-21T09:00:00',
        end: '2026-12-21T10:00:00Z',
      })
    )
    await assert.rejects(() =>
      create.parametersValidator.validate({
        summary: 'X',
        start: '2026-12-21 09:00:00Z',
        end: '2026-12-21T10:00:00Z',
      })
    )

    const expectShape = async (fn: () => Promise<unknown>) => {
      let caught: unknown = null
      try {
        await fn()
      } catch (error) {
        caught = error
      }
      assert.instanceOf(caught, InvalidConnectionRequestException)
      assert.equal((caught as InvalidConnectionRequestException).reason, 'invalid_time_shape')
    }

    // Timed event with date-only start → cross-field mismatch.
    await expectShape(() =>
      create.execute(ctxFor(user), {
        summary: 'X',
        start: '2026-12-21',
        end: '2026-12-21T10:00:00Z',
        connectionId: connection.id,
      })
    )
    assert.lengthOf(harness.calendar.callsFor('insertEvent'), 0)

    // Partial patch: start without end → mismatch.
    const update = new CalendarUpdateEventTool(harness.resolveDeps)
    await expectShape(() =>
      update.execute(ctxFor(user), {
        eventId: 'evt-personal',
        start: '2026-12-22T09:00:00Z',
        connectionId: connection.id,
      })
    )
    // Timed → allDay single-field conversion → mismatch.
    await expectShape(() =>
      update.execute(ctxFor(user), {
        eventId: 'evt-personal',
        allDay: true,
        start: '2026-12-25',
        connectionId: connection.id,
      })
    )
    assert.lengthOf(harness.calendar.callsFor('patchEvent'), 0)
  })

  test('K064-R2 planner: personal create/move queued; attendee create and shared move waiting_input', async ({
    assert,
    cleanup,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-planner@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const registry = new AssistantToolRegistry()
    registry.register(new CalendarCreateEventTool(async () => harness.resolveDeps()))
    registry.register(new CalendarUpdateEventTool(async () => harness.resolveDeps()))
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))

    const planning = await app.container.make(TaskPlanningService)
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const plan = (steps: Array<Record<string, unknown>>) =>
      planning.planTask(actorFor(user), {
        title: 'Plan',
        conversationId: conversation.id,
        steps: steps as never,
      })

    const personal = await plan([
      {
        kind: 'tool',
        toolName: 'calendar_create_event',
        title: 'Book focus',
        input: {
          summary: 'Focus',
          start: '2026-12-21T09:00:00Z',
          end: '2026-12-21T10:00:00Z',
          connectionId: connection.id,
        },
      },
    ])
    assert.equal(personal.status, 'queued', 'planned personal create queues without review')

    const attendee = await plan([
      {
        kind: 'tool',
        toolName: 'calendar_create_event',
        title: 'Book sync',
        input: {
          summary: 'Sync',
          start: '2026-12-21T09:00:00Z',
          end: '2026-12-21T10:00:00Z',
          attendees: ['bob@example.com'],
          connectionId: connection.id,
        },
      },
    ])
    assert.equal(attendee.status, 'waiting_input', 'planned attendee create needs review')

    const sharedMove = await plan([
      {
        kind: 'tool',
        toolName: 'calendar_update_event',
        title: 'Move sync',
        input: {
          eventId: 'evt-shared',
          start: '2026-12-22T09:00:00Z',
          end: '2026-12-22T10:00:00Z',
          connectionId: connection.id,
        },
      },
    ])
    assert.equal(sharedMove.status, 'waiting_input', 'planned shared-event move needs review')

    const personalMove = await plan([
      {
        kind: 'tool',
        toolName: 'calendar_update_event',
        title: 'Move focus',
        input: {
          eventId: 'evt-personal',
          start: '2026-12-22T09:00:00Z',
          end: '2026-12-22T10:00:00Z',
          connectionId: connection.id,
        },
      },
    ])
    assert.equal(personalMove.status, 'queued', 'planned personal move queues')
  })

  test('K064-R4: lowering requires opt-in; registry scan pins classifiers to the two calendar tools', async ({
    assert,
  }) => {
    const base = {
      name: 'probe_tool',
      description: 'probe',
      sensitive: true,
      execution: 'inline' as const,
      parametersSchema: { type: 'object', properties: {} },
      parametersValidator: vine.create({}),
      classifySensitivity: async () => false,
      async execute() {
        return {}
      },
    }
    const ctx = ctxFor(await createUser('k064-lowering@test.local'))
    assert.isTrue(
      await resolveToolSensitive(base, ctx, {}),
      'without opt-in a classifier may only raise'
    )
    assert.isFalse(
      await resolveToolSensitive({ ...base, classifierMayLowerSensitivity: true }, ctx, {}),
      'opt-in permits lowering'
    )

    const registry = await app.container.make(AssistantToolRegistry)
    const withClassifier = registry.list().filter((tool) => tool.classifySensitivity)
    assert.deepEqual(withClassifier.map((tool) => tool.name).sort(), [
      'calendar_create_event',
      'calendar_update_event',
    ])
    for (const tool of withClassifier) {
      assert.isTrue(tool.classifierMayLowerSensitivity === true, `${tool.name} must opt in`)
    }
  })

  test('K064-R5/R8: TOCTOU attendee appearance refuses unapproved; classifier fetch-failure and []-clearing stay sensitive', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-toctou@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)
    const ctx = ctxFor(user, connection.id)
    const update = new CalendarUpdateEventTool(harness.resolveDeps)

    // Classifier sees a personal event → non-sensitive.
    assert.isFalse(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-personal',
        start: '2026-12-22T09:00:00Z',
        end: '2026-12-22T10:00:00Z',
        connectionId: connection.id,
      })
    )
    // An attendee appears between classify and execute.
    const personal = harness.calendar.eventsById.get('evt-personal')!
    harness.calendar.eventsById.set('evt-personal', {
      ...personal,
      attendees: ['bob@example.com'],
    })
    await expectGate(
      () =>
        update.execute(ctx, {
          eventId: 'evt-personal',
          start: '2026-12-22T09:00:00Z',
          end: '2026-12-22T10:00:00Z',
          connectionId: connection.id,
        }),
      'approval_required'
    )
    assert.lengthOf(harness.calendar.callsFor('patchEvent'), 0, 'never patches unapproved')

    // The same execution carrying an approval proceeds (never downgraded).
    const approved = (await update.execute(
      { ...ctx, approved: true },
      {
        eventId: 'evt-personal',
        start: '2026-12-22T09:00:00Z',
        end: '2026-12-22T10:00:00Z',
        connectionId: connection.id,
      }
    )) as unknown as { outcome: string }
    assert.equal(approved.outcome, 'updated')
    assert.lengthOf(harness.calendar.callsFor('patchEvent'), 1)

    // Fetch failure at classify time → sensitive (fail-safe).
    harness.calendar.eventsById.set('evt-personal', personal)
    harness.calendar.failGetEvent = true
    assert.isTrue(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-personal',
        start: '2026-12-22T09:00:00Z',
        end: '2026-12-22T10:00:00Z',
        connectionId: connection.id,
      })
    )
    harness.calendar.failGetEvent = false

    // attendees: [] removal on a shared event → sensitive (existing wins).
    assert.isTrue(
      await resolveToolSensitive(update, ctx, {
        eventId: 'evt-shared',
        attendees: [],
        connectionId: connection.id,
      })
    )
  })

  test('K064-R7/R8 runner: shared update and delete park for approval, then execute with externalOnly', async ({
    assert,
    cleanup,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-park@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    async function makeStep(toolName: string, input: Record<string, unknown>) {
      const taskRow = await Task.create({
        userId: user.id,
        conversationId: conversation.id,
        title: 'Calendar step',
        status: 'queued',
        pausedReason: null,
        plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
        unitsSpent: '0',
        startedAt: null,
        finishedAt: null,
      })
      await TaskStep.create({
        userId: user.id,
        taskId: taskRow.id,
        seq: 1,
        kind: 'tool',
        toolName,
        sensitive: true,
        connectionId: connection.id,
        input,
        output: null,
        status: 'pending',
        idempotencyKey: null,
        attempt: 1,
        error: null,
        dependsOn: [],
      })
      return taskRow
    }

    const registry = new AssistantToolRegistry()
    registry.register(new CalendarUpdateEventTool(async () => harness.resolveDeps()))
    registry.register(new CalendarDeleteEventTool(async () => harness.resolveDeps()))
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))
    const runner = await app.container.make(TaskRunnerService)
    const approvals = await app.container.make(ApprovalService)

    const updateTask = await makeStep('calendar_update_event', {
      eventId: 'evt-shared',
      start: '2026-12-22T09:00:00Z',
      end: '2026-12-22T10:00:00Z',
    })
    await runner.dispatchTask(updateTask.id)
    const waitingUpdate = await Task.findOrFail(updateTask.id)
    assert.equal(waitingUpdate.status, 'waiting_approval')
    assert.lengthOf(harness.calendar.callsFor('patchEvent'), 0)
    const pendingUpdate = await Approval.query()
      .where('taskId', updateTask.id)
      .where('status', 'pending')
    assert.lengthOf(pendingUpdate, 1)
    await approvals.decide(actorFor(user), pendingUpdate[0].id, 'approve', { via: 'dashboard' })
    assert.equal(await runner.dispatchTask(updateTask.id), 'completed')
    assert.lengthOf(harness.calendar.callsFor('patchEvent'), 1)
    assert.equal(harness.calendar.callsFor('patchEvent')[0].args.sendUpdates, 'externalOnly')

    const deleteTask = await makeStep('calendar_delete_event', { eventId: 'evt-shared' })
    await runner.dispatchTask(deleteTask.id)
    const waitingDelete = await Task.findOrFail(deleteTask.id)
    assert.equal(waitingDelete.status, 'waiting_approval')
    assert.lengthOf(harness.calendar.callsFor('deleteEvent'), 0)
    const pendingDelete = await Approval.query()
      .where('taskId', deleteTask.id)
      .where('status', 'pending')
    assert.lengthOf(pendingDelete, 1)
    await approvals.decide(actorFor(user), pendingDelete[0].id, 'approve', { via: 'dashboard' })
    assert.equal(await runner.dispatchTask(deleteTask.id), 'completed')
    assert.lengthOf(harness.calendar.callsFor('deleteEvent'), 1)
    assert.equal(harness.calendar.callsFor('deleteEvent')[0].args.sendUpdates, 'externalOnly')
  })

  test('K064-R7: personal insert/patch/delete omit sendUpdates; attendee insert sends externalOnly', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k064-sendupdates@test.local')
    await configureCalendar(harness, user)
    const connection = await connectReadOnly(harness, user)
    await upgradeToWrite(harness, user, connection.id)

    const create = new CalendarCreateEventTool(harness.resolveDeps)
    await create.execute(ctxFor(user), {
      summary: 'Solo',
      start: '2026-12-21T09:00:00Z',
      end: '2026-12-21T10:00:00Z',
      connectionId: connection.id,
    })
    assert.isUndefined(harness.calendar.callsFor('insertEvent')[0].args.sendUpdates)

    await create.execute(
      { ...ctxFor(user), approved: true },
      {
        summary: 'With Bob',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        attendees: ['bob@example.com'],
        connectionId: connection.id,
      }
    )
    assert.equal(harness.calendar.callsFor('insertEvent')[1].args.sendUpdates, 'externalOnly')

    const del = new CalendarDeleteEventTool(harness.resolveDeps)
    await del.execute(
      { ...ctxFor(user), approved: true },
      {
        eventId: 'evt-personal',
        connectionId: connection.id,
      }
    )
    assert.isUndefined(harness.calendar.callsFor('deleteEvent')[0].args.sendUpdates)
  })

  test('definition: calendar scopes URI-form (calendar.events, never full calendar scope)', async ({
    assert,
  }) => {
    const registry = new StaticConnectorRegistry()
    const definition = registry.get('google_calendar')
    assert.exists(definition)
    assert.deepEqual(definition?.readScopes, [
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/calendar.readonly',
    ])
    assert.deepEqual(definition?.writeScopes, ['https://www.googleapis.com/auth/calendar.events'])
    assert.deepEqual(definition?.tools, [
      'calendar_list_calendars',
      'calendar_list_events',
      'calendar_create_event',
      'calendar_update_event',
      'calendar_delete_event',
    ])
  })
})
