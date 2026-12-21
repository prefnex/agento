import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Connection from '#models/connection'
import ConnectionPermission from '#models/connection_permission'
import UserSecret from '#models/user_secret'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Monitor from '#models/monitor'
import Memory from '#models/memory'
import ActivityLog from '#models/activity_log'
import Notification from '#models/notification'
import AssistantToolRegistry from '#agent/tools/registry'
import StaticConnectorRegistry from '#integrations/connectors/connector_registry'
import type { ConnectorDefinition } from '#contracts/connector'
import {
  ConnectorOAuthTransport,
  ConnectorRefreshError,
  type ConnectorOAuthCredentials,
  type OAuthTokenBundle,
} from '#contracts/connector_oauth_transport'
import ResourceLimits from '#contracts/extensions/resource_limits'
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
import SecuritySettingsService from '#services/settings/security_settings_service'
import DeviceService from '#services/account/device_service'
import ConnectionService, {
  type CompleteOAuthInput,
} from '#services/connections/connection_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import ConnectorToolGate from '#services/connections/connector_tool_gate'
import TaskRunnerService from '#services/tasks/task_runner_service'
import { ListConnectionsTool } from '#agent/tools/connection_tools'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'
import type { Actor } from '#services/actor'
import type { HttpContext } from '@adonisjs/core/http'

/**
 * K062 connector framework proofs. A stub connector definition plus a
 * fake Ally transport stand in for a real provider app: the OAuth
 * round-trip (start scopes → callback → read-only row + encrypted
 * K041 tokens) runs through the real controllers with the fake
 * driver, and the service rules (INT-11 upgrade/downgrade, INT-13
 * gate refusal + runner pause, INT-20/21 disconnect cascade, INT-22
 * memory question, INT-23 stopped/reconnect, INT-05 ambiguity + cap,
 * INT-15 activity, INT-42 disablement, erasure chunk) run against
 * the real database with the fake transport's refresh programmable.
 */

const STUB_DEFINITION: ConnectorDefinition = {
  id: 'stubmail',
  category: 'email',
  displayNameKey: 'connections.connectors.gmail.name',
  allyDriver: 'stub',
  readScopes: ['mail.read'],
  writeScopes: ['mail.send', 'mail.modify'],
  readPermissions: ['read'],
  writePermissions: ['draft', 'send'],
  permissionScopes: {
    read: ['mail.read'],
    draft: ['mail.modify'],
    send: ['mail.send'],
  },
  allowedHost: 'mail.example.com',
  supportsRefresh: true,
  envClientIdKeys: [],
  envClientSecretKeys: [],
  tools: [],
}

class FakeAllyDriver {
  requestedScopes: string[] = []
  requestedParams: Record<string, string> = {}
  deny = false

  constructor(private ctx: HttpContext) {}

  scopes(values: string[]) {
    this.requestedScopes = values
    return this
  }

  param(key: string, value: string) {
    this.requestedParams[key] = value
    return this
  }

  async redirect(callback?: (request: FakeAllyDriver) => void) {
    callback?.(this)
    this.ctx.response.redirect('https://provider.example/authorize')
  }

  accessDenied() {
    return this.deny
  }

  hasError() {
    return false
  }

  getError() {
    return null
  }

  mismatch = false
  throwOnUser = false

  stateMisMatch() {
    return this.mismatch
  }

  async user() {
    if (this.throwOnUser) {
      throw new Error('missing authorization code')
    }
    return {
      id: 'ext-acct-1',
      nickName: 'me',
      name: 'Me Myself',
      email: 'me@example.com',
      emailVerificationState: 'verified' as const,
      avatarUrl: null,
      token: {
        token: 'access-token-123',
        type: 'bearer',
        refreshToken: 'refresh-token-456',
        expiresIn: 3600,
        scope:
          'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly',
      },
      original: {},
    }
  }
}

class FakeTransport extends ConnectorOAuthTransport {
  driver: FakeAllyDriver | null = null
  refreshCalls: string[] = []
  refreshOutcome: OAuthTokenBundle | Error | null = null
  deny = false
  mismatch = false
  throwOnUser = false

  createDriver(ctx: HttpContext) {
    this.driver = new FakeAllyDriver(ctx)
    this.driver.deny = this.deny
    this.driver.mismatch = this.mismatch
    this.driver.throwOnUser = this.throwOnUser
    return this.driver as never
  }

  async refreshAccessToken(
    _definition: ConnectorDefinition,
    _credentials: ConnectorOAuthCredentials,
    refreshToken: string
  ): Promise<OAuthTokenBundle> {
    this.refreshCalls.push(refreshToken)
    if (this.refreshOutcome instanceof Error) {
      throw this.refreshOutcome
    }
    return (
      this.refreshOutcome ?? {
        accessToken: 'refreshed-access',
        refreshToken: 'refreshed-refresh',
        expiresAt: new Date(Date.now() + 3600_000),
      }
    )
  }
}

interface Harness {
  connections: ConnectionService
  credentials: ConnectorCredentialsService
  gate: ConnectorToolGate
  secrets: UserSecretService
  transport: FakeTransport
  registry: StaticConnectorRegistry
}

async function makeHarness(): Promise<Harness> {
  const transport = new FakeTransport()
  const registry = new StaticConnectorRegistry([STUB_DEFINITION])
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
  const secrets = await app.container.make(UserSecretService)
  const connections = new ConnectionService(
    new ConnectionRepository(),
    new ConnectionPermissionRepository(),
    registry,
    credentials,
    secrets,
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
  return { connections, credentials, gate, secrets, transport, registry }
}

async function createUser(email: string, role?: string): Promise<User> {
  return User.create({
    fullName: 'Connections Tester',
    email,
    password: 'secret-password',
    role: role ?? 'user',
    status: 'active',
    locale: 'en',
    timezone: 'UTC',
  })
}

function actorFor(user: User): Actor {
  return { userId: user.id, via: 'dashboard' }
}

async function configureStub(harness: Harness, admin: User): Promise<void> {
  await harness.credentials.saveFromAdmin({ userId: admin.id, via: 'admin' }, 'stubmail', {
    clientId: 'stub-client-id',
    clientSecret: 'stub-client-secret',
  })
}

function connectInput(partial: Partial<CompleteOAuthInput> = {}): CompleteOAuthInput {
  return {
    connector: 'stubmail',
    intent: 'connect',
    externalAccountId: 'ext-acct-1',
    label: 'me@example.com',
    accessToken: 'access-token-123',
    refreshToken: 'refresh-token-456',
    accessExpiresAt: new Date(Date.now() + 3600_000),
    grantedScopes: ['mail.read'],
    ...partial,
  }
}

async function grantsFor(connectionId: string): Promise<string[]> {
  const rows = await ConnectionPermission.query().where('connection_id', connectionId)
  return rows.map((row) => row.permission).sort()
}

async function secretsFor(connectionId: string): Promise<UserSecret[]> {
  return UserSecret.query().where('connection_id', connectionId)
}

async function activityActions(userId: string): Promise<string[]> {
  const rows = await ActivityLog.query().where('user_id', userId).orderBy('id', 'asc')
  return rows.map((row) => row.action)
}

async function makeTaskWithStep(
  user: User,
  connectionId: string,
  toolName = 'send_tool'
): Promise<{ task: Task; step: TaskStep }> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await conversations.getOrProvisionMain(user.id)
  const task = await Task.create({
    userId: user.id,
    conversationId: conversation.id,
    title: 'Send the report',
    status: 'queued',
    pausedReason: null,
    plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
    unitsSpent: '0',
    startedAt: null,
    finishedAt: null,
  })
  const step = await TaskStep.create({
    userId: user.id,
    taskId: task.id,
    seq: 1,
    kind: 'tool',
    toolName,
    sensitive: false,
    connectionId,
    input: {},
    output: null,
    status: 'pending',
    idempotencyKey: null,
    attempt: 1,
    error: null,
    dependsOn: [],
  })
  return { task, step }
}

async function makeMonitor(user: User, connectionId: string): Promise<Monitor> {
  return Monitor.create({
    userId: user.id,
    kind: 'date',
    condition: { targetDate: '2027-01-01', thresholdDays: 7, label: 'Deadline' },
    connectionId,
    targetUrl: null,
    checkEvery: '1 day' as never,
    nextCheckAt: DateTime.now().plus({ days: 1 }),
    endsAt: null,
    lastStateHash: null,
    lastStateText: null,
    expiryAskedAt: null,
    standingApprovalId: null,
    status: 'active',
  })
}

async function makeMemory(user: User, connectionId: string): Promise<Memory> {
  return Memory.create({
    userId: user.id,
    type: 'fact',
    content: 'User prefers morning reports',
    sensitive: false,
    source: 'connector',
    sourceMessageId: null,
    sourceConnectionId: connectionId,
    confirmedAt: DateTime.now(),
  })
}

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

/** Predicate-form rejection check (this Japa version's rejects takes no predicate). */
async function expectRejects(
  fn: () => Promise<unknown>,
  predicate: (error: unknown) => boolean
): Promise<void> {
  let caught: unknown = null
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  if (caught === null) {
    throw new Error('expected the call to reject, but it resolved')
  }
  if (!predicate(caught)) {
    throw caught
  }
}

test.group('Connector framework (K062)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('INT-01/04/11: OAuth completion lands a read-only connection with encrypted K041 tokens', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-connect@test.local')
    await configureStub(harness, user)

    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())
    assert.equal(connection.connector, 'stubmail')
    assert.equal(connection.accessLevel, 'read')
    assert.equal(connection.status, 'active')
    assert.deepEqual(await grantsFor(connection.id), ['read'])

    const secrets = await secretsFor(connection.id)
    assert.lengthOf(secrets, 2)
    assert.deepEqual(secrets.map((secret) => secret.kind).sort(), ['oauth_access', 'oauth_refresh'])
    for (const secret of secrets) {
      assert.equal(secret.allowedHost, 'mail.example.com')
      assert.notInclude(secret.ciphertext.toString('utf8'), 'access-token-123')
      assert.notInclude(secret.ciphertext.toString('utf8'), 'refresh-token-456')
    }
    // INT-15: the connect wrote its activity line in the same transaction.
    assert.include(await activityActions(user.id), 'connection.connected')
  })

  test('INT-05: second account connects with its own label; same external account twice refused', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-second@test.local')
    await configureStub(harness, user)

    const first = await harness.connections.completeOAuth(actorFor(user), connectInput())
    const second = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-2', label: 'work@example.com' })
    )
    assert.notEqual(first.id, second.id)
    assert.equal(second.label, 'work@example.com')

    await expectRejects(
      () => harness.connections.completeOAuth(actorFor(user), connectInput()),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'already_connected'
    )
  })

  test('INT-11/CN-02: upgrade requests only added scopes and grants write; downgrade revokes write grants instantly', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-upgrade@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())

    assert.deepEqual(harness.connections.upgradeScopesFor(connection), ['mail.send', 'mail.modify'])

    // K062-R2: partial provider grant (only mail.send) must NOT
    // raise the level; only the granted write permission lands.
    const partial = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'upgrade',
        connectionId: connection.id,
        grantedScopes: ['mail.send'],
        accessToken: 'access-token-789',
      })
    )
    assert.equal(partial.accessLevel, 'read', 'partial grant stays read')
    assert.deepEqual(await grantsFor(connection.id), ['read', 'send'])

    // Full provider grant (both write scopes) raises to write.
    const upgraded = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'upgrade',
        connectionId: connection.id,
        grantedScopes: ['mail.send', 'mail.modify'],
        accessToken: 'access-token-790',
      })
    )
    assert.equal(upgraded.accessLevel, 'write')
    assert.deepEqual(await grantsFor(connection.id), ['draft', 'read', 'send'])
    assert.include(upgraded.grantedScopeList, 'mail.read')
    assert.include(upgraded.grantedScopeList, 'mail.send')
    assert.include(await activityActions(user.id), 'connection.access_level_changed')

    // No-write-scope grant on a fresh read link stays read (R2 case).
    const fresh = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-9', label: 'fresh@example.com' })
    )
    const stillRead = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'upgrade',
        connectionId: fresh.id,
        externalAccountId: 'ext-acct-9',
        grantedScopes: [],
        accessToken: 'access-token-791',
      })
    )
    assert.equal(stillRead.accessLevel, 'read')
    assert.deepEqual(await grantsFor(fresh.id), ['read'])

    const downgraded = await harness.connections.setAccessLevel(
      actorFor(user),
      connection.id,
      'read'
    )
    assert.equal(downgraded.accessLevel, 'read')
    assert.deepEqual(await grantsFor(connection.id), ['read'])

    // Raising through the direct setter is refused (needs OAuth round).
    await expectRejects(
      () => harness.connections.setAccessLevel(actorFor(user), connection.id, 'write'),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException &&
        error.reason === 'invalid_access_level'
    )
  })

  test('INT-13/CN-04: gate refuses typed — upgrade_required for write permission on a read link, permission_denied otherwise, connection_stopped when stopped', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-gate@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())

    const readable = await harness.gate.assertUsable({
      userId: user.id,
      connectionId: connection.id,
      permission: 'read',
    })
    assert.equal(readable.id, connection.id)

    await expectRejects(
      () =>
        harness.gate.assertUsable({
          userId: user.id,
          connectionId: connection.id,
          permission: 'send',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException &&
        error.gateCode === 'upgrade_required' &&
        error.permission === 'send' &&
        error.connectionId === connection.id
    )
    await expectRejects(
      () =>
        harness.gate.assertUsable({
          userId: user.id,
          connectionId: connection.id,
          permission: 'bogus',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException && error.gateCode === 'permission_denied'
    )

    await harness.connections.markStopped(actorFor(user), connection.id, 'revoked_upstream')
    await expectRejects(
      () =>
        harness.gate.assertUsable({
          userId: user.id,
          connectionId: connection.id,
          permission: 'read',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException && error.gateCode === 'connection_stopped'
    )
  })

  test('INT-05: ambiguous account reference refuses with the candidate list instead of guessing', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-ambiguous@test.local')
    await configureStub(harness, user)
    await harness.connections.completeOAuth(actorFor(user), connectInput())
    const second = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-2', label: 'work@example.com' })
    )

    await expectRejects(
      () => harness.gate.resolveConnectionForTool({ userId: user.id, connector: 'stubmail' }),
      (error: unknown) =>
        error instanceof ConnectorGateException &&
        error.gateCode === 'ambiguous_connection' &&
        error.candidates.length === 2
    )

    const picked = await harness.gate.resolveConnectionForTool({
      userId: user.id,
      connector: 'stubmail',
      reference: 'work@example.com',
    })
    assert.equal(picked.id, second.id)

    await expectRejects(
      () =>
        harness.gate.resolveConnectionForTool({
          userId: user.id,
          connector: 'stubmail',
          reference: 'nobody@example.com',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException &&
        error.gateCode === 'ambiguous_connection' &&
        error.candidates.length === 2
    )
  })

  test('INT-20/21: disconnect revokes instantly — secrets wiped, tasks paused, monitors stopped, owner told what stopped; INT-22 default keeps memory', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-disconnect@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())
    const { task } = await makeTaskWithStep(user, connection.id)
    const monitor = await makeMonitor(user, connection.id)
    const memory = await makeMemory(user, connection.id)

    const outcome = await harness.connections.disconnect(actorFor(user), connection.id)
    assert.deepEqual(outcome.stoppedTaskTitles, ['Send the report'])
    assert.equal(outcome.stoppedMonitorCount, 1)
    assert.equal(outcome.erasedMemories, 0)

    const row = await Connection.findOrFail(connection.id)
    assert.equal(row.status, 'revoked')
    assert.lengthOf(await secretsFor(connection.id), 0, 'tokens wiped (K041 doorway)')

    const pausedTask = await Task.findOrFail(task.id)
    assert.equal(pausedTask.status, 'paused')
    assert.equal(pausedTask.pausedReason, 'connection')

    const stoppedMonitor = await Monitor.findOrFail(monitor.id)
    assert.equal(stoppedMonitor.status, 'stopped')
    assert.exists(await Memory.find(memory.id), 'INT-22 default: provided memory kept')
    assert.include(await activityActions(user.id), 'connection.disconnected')

    const notice = await Notification.query()
      .where('user_id', user.id)
      .where('group_key', `task:${task.id}:task.paused_resource`)
      .first()
    assert.exists(notice, 'owner notified about the paused task')
  })

  test('INT-22: disconnect with erase opt-in erases only that connection’s memories', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-erase-mem@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())
    const keep = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-2', label: 'other@example.com' })
    )
    const doomed = await makeMemory(user, connection.id)
    const spared = await makeMemory(user, keep.id)

    const outcome = await harness.connections.disconnect(actorFor(user), connection.id, {
      eraseMemories: true,
    })
    assert.equal(outcome.erasedMemories, 1)
    assert.isNull(await Memory.find(doomed.id))
    assert.exists(await Memory.find(spared.id))
  })

  test('INT-23: refresh failure marks stopped, pauses dependents and notifies; reconnect auto-resumes', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-stopped@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ accessExpiresAt: new Date(Date.now() - 1000) })
    )
    const { task } = await makeTaskWithStep(user, connection.id)
    const monitor = await makeMonitor(user, connection.id)

    harness.transport.refreshOutcome = new ConnectorRefreshError(
      'token refresh failed: invalid_grant',
      {
        transient: false,
        status: 400,
      }
    )
    await expectRejects(
      () => harness.connections.getUsableAccessToken(actorFor(user), connection.id),
      (error: unknown) =>
        error instanceof ConnectorGateException && error.gateCode === 'connection_stopped'
    )

    const stoppedRow = await Connection.findOrFail(connection.id)
    assert.equal(stoppedRow.status, 'stopped')
    const pausedRow = await Task.findOrFail(task.id)
    assert.equal(pausedRow.status, 'paused')
    const pausedReasonRow = await Task.findOrFail(task.id)
    assert.equal(pausedReasonRow.pausedReason, 'connection')
    const stoppedMonitor2 = await Monitor.findOrFail(monitor.id)
    assert.equal(stoppedMonitor2.status, 'stopped')
    const notice = await Notification.query()
      .where('user_id', user.id)
      .where('group_key', `connection:${connection.id}:stopped`)
      .first()
    assert.exists(notice, 'owner notified with the stopped state')
    assert.include(await activityActions(user.id), 'connection.stopped')

    const reconnected = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'reconnect',
        connectionId: connection.id,
        accessToken: 'fresh-access',
        grantedScopes: [],
      })
    )
    assert.equal(reconnected.status, 'active')
    const resumedTask = await Task.findOrFail(task.id)
    assert.equal(resumedTask.status, 'queued', 'connection-paused task auto-resumes on reconnect')
    assert.isNull(resumedTask.pausedReason)
    const activeMonitorRow = await Monitor.findOrFail(monitor.id)
    assert.equal(activeMonitorRow.status, 'active')
    assert.include(await activityActions(user.id), 'connection.reconnected')
  })

  test('SCR-07: expired access token refreshes on use and the new bundle is re-stored encrypted', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-refresh@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ accessExpiresAt: new Date(Date.now() - 1000) })
    )

    const token = await harness.connections.getUsableAccessToken(actorFor(user), connection.id)
    assert.equal(token, 'refreshed-access')
    assert.deepEqual(harness.transport.refreshCalls, ['refresh-token-456'])

    const stored = await harness.secrets.resolveConnectionToken(
      user.id,
      connection.id,
      'oauth_access',
      'mail.example.com'
    )
    assert.equal(stored?.value, 'refreshed-access')
    const row = await Connection.findOrFail(connection.id)
    assert.exists(row.lastUsedAt, 'INT-06 last used stamped')
  })

  test('INT-15: grant/revoke permission writes activity in the same transaction; out-of-level grant refused', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-perms@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ intent: 'connect' })
    )
    // Raise first so `send` is in-level.
    await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'upgrade',
        connectionId: connection.id,
        grantedScopes: ['mail.send', 'mail.modify'],
      })
    )

    await harness.connections.revokePermission(actorFor(user), connection.id, 'send')
    assert.notInclude(await grantsFor(connection.id), 'send')
    await harness.connections.grantPermission(actorFor(user), connection.id, 'send')
    assert.include(await grantsFor(connection.id), 'send')

    const actions = await activityActions(user.id)
    assert.include(actions, 'connection.permission_revoked')
    assert.include(actions, 'connection.permission_granted')

    await expectRejects(
      () => harness.connections.grantPermission(actorFor(user), connection.id, 'bogus'),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'invalid_permission'
    )
  })

  test('INT-09/42: disabling a connector refuses new connects and hides it, other connectors unaffected; INT-05 cap enforced', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-disabled@test.local')
    const admin = { userId: user.id, via: 'admin' as const }
    await configureStub(harness, user)

    await harness.credentials.setEnabled(admin, 'stubmail', false)
    await expectRejects(
      () => harness.connections.assertConnectable(actorFor(user), 'stubmail'),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'connector_disabled'
    )
    const available = await harness.connections.listAvailable(actorFor(user))
    assert.isFalse(available.find((entry) => entry.definition.id === 'stubmail')?.enabled)

    await harness.credentials.setEnabled(admin, 'stubmail', true)
    await harness.credentials.setMaxActive(admin, 1)
    await harness.connections.completeOAuth(actorFor(user), connectInput())
    await expectRejects(
      () => harness.connections.assertConnectable(actorFor(user), 'stubmail'),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'connection_limit'
    )
    await expectRejects(
      () =>
        harness.connections.completeOAuth(
          actorFor(user),
          connectInput({ externalAccountId: 'ext-acct-2', label: 'second@example.com' })
        ),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'connection_limit'
    )
  })

  test('INT-13/CN-04 runner: a gated tool against a read-only link never executes; the task pauses with the upgrade payload', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('k062-runner@test.local')
    const adminUser = await createUser('k062-runner-admin@test.local')
    const harness = await makeHarness()
    await configureStub(harness, adminUser)
    // The runner's gate reads the REAL registry, so seed a gmail row directly.
    const connection = await Connection.create({
      userId: user.id,
      connector: 'gmail',
      externalAccountId: 'ext-gmail-1',
      label: 'me@gmail.com',
      accessLevel: 'read',
      askLevel: null,
      status: 'active',
      grantedScopes: JSON.stringify(['gmail.readonly']),
      connectedAt: DateTime.now(),
    })
    await ConnectionPermission.create({
      userId: user.id,
      connectionId: connection.id,
      permission: 'read',
      resource: null,
    })
    const { task, step } = await makeTaskWithStep(user, connection.id, 'send_gmail')

    let executed = false
    const registry = new AssistantToolRegistry()
    registry.register({
      name: 'send_gmail',
      category: 'gmail',
      description: 'fake gated sender',
      sensitive: false,
      execution: 'inline',
      connectionPermission: 'send',
      parametersSchema: { type: 'object', properties: {}, additionalProperties: false },
      parametersValidator: vine.create({}),
      async execute() {
        executed = true
        return { sent: true }
      },
    })
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))

    const runner = await app.container.make(TaskRunnerService)
    const outcome = await runner.dispatchTask(task.id)
    assert.equal(outcome, 'paused_resource')
    assert.isFalse(executed, 'tool must not execute against a read-only link')

    const paused = await Task.findOrFail(task.id)
    assert.equal(paused.status, 'paused')
    assert.equal(paused.pausedReason, 'connection')
    const parkedStep = await TaskStep.findOrFail(step.id)
    assert.equal(parkedStep.status, 'pending')
    assert.equal(parkedStep.error, 'upgrade_required')
    const output = parkedStep.output as Record<string, unknown> | null
    assert.equal(output?.permission, 'send')
    assert.equal(output?.connectionId, connection.id)
  })

  test('INT-06 chat half: list_connections tool lists links without token material', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-chat@test.local')
    await configureStub(harness, user)
    await harness.connections.completeOAuth(actorFor(user), connectInput())

    const tool = new ListConnectionsTool(async () => ({ connections: harness.connections }))
    const result = (await tool.execute(
      {
        userId: user.id,
        conversationId: '00000000-0000-7000-8000-000000000000',
        taskId: '00000000-0000-7000-8000-000000000000',
        signal: new AbortController().signal,
      },
      {}
    )) as { outcome: string; connections: Array<Record<string, unknown>> }
    assert.equal(result.outcome, 'listed')
    assert.lengthOf(result.connections, 1)
    assert.equal(result.connections[0].connector, 'stubmail')
    const serialized = JSON.stringify(result)
    assert.notInclude(serialized, 'access-token-123')
    assert.notInclude(serialized, 'refresh-token-456')
    assert.notInclude(serialized, 'ext-acct-1')
  })

  test('erasure chunk: delete-all wipes connections + permissions and detaches secrets/memory FKs', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-erasure@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())
    const memory = await makeMemory(user, connection.id)

    const deleted = await db.transaction(async (trx) =>
      harness.connections.deleteAllConnectionsInTransaction(user.id, trx)
    )
    assert.equal(deleted, 1)
    assert.isNull(await Connection.find(connection.id))
    assert.lengthOf(await ConnectionPermission.query().where('connection_id', connection.id), 0)
    // FK SET NULL: memory survives the row wipe, detached (the
    // everything scope deletes the memory in its own earlier chunk).
    const surviving = await Memory.find(memory.id)
    assert.exists(surviving)
    assert.isNull(surviving!.sourceConnectionId)
  })

  test('HTTP: dashboard renders, OAuth callback (fake Ally driver) lands a read-only link, admin credentials save encrypted', async ({
    assert,
    cleanup,
    client,
  }) => {
    const fakeTransport = new FakeTransport()
    app.container.swap(ConnectorOAuthTransport, () => fakeTransport)
    cleanup(() => app.container.restore(ConnectorOAuthTransport))

    const user = await createUser('k062-http@test.local')
    const admin = await createUser('k062-http-admin@test.local', 'instance_admin')
    // Under NODE_ENV=test the admins 2FA mandate funnels this admin
    // to /settings/security before any admin route — relax it here.
    const securitySettings = await app.container.make(SecuritySettingsService)
    await securitySettings.save(
      { userId: admin.id, via: 'admin' },
      { requireTwoFactorForAll: false, requireTwoFactorForAdmins: false }
    )
    const session = await authSessionFor(user)
    const adminSession = await authSessionFor(admin)

    // Admin saves the gmail OAuth app (K062-Q1 A) — stored encrypted.
    const saved = await client
      .patch('/admin/connectors/credentials')
      .withSession(adminSession)
      .withCsrfToken()
      .form({ connectorId: 'gmail', clientId: 'gid-1', clientSecret: 'gsecret-1' })
      .redirects(0)
    saved.assertStatus(302)
    const [row] = await db
      .from('instance_settings')
      .where('key', 'connector_oauth:gmail')
      .select('secret_value_encrypted')
    assert.exists(row)
    assert.notInclude(Buffer.from(row.secret_value_encrypted).toString('utf8'), 'gsecret-1')

    // Dashboard renders with the available tiles.
    const page = await client.get('/connections').withSession(session).withInertia()
    page.assertStatus(200)
    const available = page.inertiaProps.available as Array<Record<string, unknown>>
    assert.isTrue(available.some((entry) => entry.id === 'gmail' && entry.configured === true))

    // Start: the fake driver captures the LEAST (read) scopes (CN-02).
    const start = await client
      .get('/connections/gmail/start')
      .withSession(session)
      .withInertia()
      .redirects(0)
    assert.include([200, 302], start.status())
    assert.exists(fakeTransport.driver, 'Ally driver created lazily with credentials')
    assert.deepEqual(fakeTransport.driver!.requestedScopes, [
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/gmail.readonly',
    ])

    // Callback: session state as the start route wrote it (single-use).
    const callback = await client
      .get('/connections/gmail/callback')
      .withSession({
        ...session,
        connector_oauth_state: {
          userId: user.id,
          connector: 'gmail',
          intent: 'connect',
          connectionId: null,
          requestedScopes: [
            'https://www.googleapis.com/auth/userinfo.email',
            'https://www.googleapis.com/auth/gmail.readonly',
          ],
        },
      })
      .redirects(0)
    callback.assertStatus(302)
    const connection = await Connection.query().where('user_id', user.id).first()
    assert.exists(connection)
    assert.equal(connection!.connector, 'gmail')
    assert.equal(connection!.accessLevel, 'read', 'INT-11: new link starts read-only')
    assert.equal(connection!.externalAccountId, 'ext-acct-1')
    assert.deepEqual(await grantsFor(connection!.id), ['read'])
    const secrets = await secretsFor(connection!.id)
    assert.lengthOf(secrets, 2)
    assert.notInclude(secrets[0].ciphertext.toString('utf8'), 'access-token-123')

    // Disabled connector: start refuses (no driver created).
    fakeTransport.driver = null
    const store = await app.container.make(ConnectorCredentialsService)
    await store.setEnabled({ userId: admin.id, via: 'admin' }, 'gmail', false)
    const refused = await client
      .get('/connections/gmail/start')
      .withSession(session)
      .withInertia()
      .redirects(0)
    assert.include([200, 302], refused.status())
    assert.isNull(fakeTransport.driver, 'no OAuth round for a disabled connector')
    assert.equal(
      await Connection.query()
        .where('user_id', user.id)
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      1,
      'refusal created nothing'
    )
  })

  test('K062-R3/R9: sweeper resumes connection-paused tasks only when the link is active again; reconnect from revoked resumes dependents', async ({
    assert,
    cleanup,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-sweeper@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())
    const { task } = await makeTaskWithStep(user, connection.id)
    await makeMonitor(user, connection.id)
    await harness.connections.disconnect(actorFor(user), connection.id)
    const pausedRow = await Task.findOrFail(task.id)
    assert.equal(pausedRow.status, 'paused')

    const runner = await app.container.make(TaskRunnerService)
    const pausedRowsBefore = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'task.paused')
      .count('* as total')
    const pausedCountBefore = pausedRowsBefore[0].$extras.total
    await runner.runSweep()
    const afterSweep = await Task.findOrFail(task.id)
    assert.equal(afterSweep.status, 'paused', 'disconnected link: sweeper must not resume')
    assert.equal(afterSweep.pausedReason, 'connection')
    const pausedRowsAfter = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'task.paused')
      .count('* as total')
    const pausedCountAfter = pausedRowsAfter[0].$extras.total
    assert.equal(
      pausedCountAfter,
      pausedCountBefore,
      'no pause/resume activity spam from the sweep'
    )

    // Link active again (revived outside the service resume path):
    // the sweeper now resumes it.
    const repo = new ConnectionRepository()
    await repo.transitionStatus(user.id, connection.id, ['revoked'], 'active')
    await runner.runSweep()
    const resumed = await Task.findOrFail(task.id)
    assert.isNull(resumed.pausedReason, 'sweeper resumed once the connection was active')

    // R9: a fresh disconnect -> reconnect (from revoked) resumes too.
    const second = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-2', label: 'second@example.com' })
    )
    const { task: task2 } = await makeTaskWithStep(user, second.id)
    const monitor2 = await makeMonitor(user, second.id)
    await harness.connections.disconnect(actorFor(user), second.id)
    const monitor2Row = await Monitor.findOrFail(monitor2.id)
    assert.equal(monitor2Row.stoppedReason, 'connection')
    const reconnected = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({
        intent: 'reconnect',
        connectionId: second.id,
        externalAccountId: 'ext-acct-2',
        accessToken: 'fresh-again',
        grantedScopes: [],
      })
    )
    assert.equal(reconnected.status, 'active')
    const task2Row = await Task.findOrFail(task2.id)
    assert.equal(task2Row.status, 'queued', 'revoked reconnect resumes tasks')
    const resumedMonitor = await Monitor.findOrFail(monitor2.id)
    assert.equal(
      resumedMonitor.status,
      'active',
      'revoked reconnect resumes connection-stopped monitors'
    )
    assert.isNull(resumedMonitor.stoppedReason)
    void cleanup
  })

  test('K062-R4: upgrade/reconnect with a different provider account is refused without storing tokens; revoked-link upgrade refused', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-mismatch@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(actorFor(user), connectInput())

    await expectRejects(
      () =>
        harness.connections.completeOAuth(
          actorFor(user),
          connectInput({
            intent: 'upgrade',
            connectionId: connection.id,
            externalAccountId: 'someone-else',
            grantedScopes: ['mail.send', 'mail.modify'],
            accessToken: 'wrong-account-token',
          })
        ),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'account_mismatch'
    )
    const stored = await harness.secrets.resolveConnectionToken(
      user.id,
      connection.id,
      'oauth_access',
      'mail.example.com'
    )
    assert.equal(stored?.value, 'access-token-123', 'mismatched round stored nothing')
    const levelRow = await Connection.findOrFail(connection.id)
    assert.equal(levelRow.accessLevel, 'read')

    await expectRejects(
      () =>
        harness.connections.completeOAuth(
          actorFor(user),
          connectInput({
            intent: 'reconnect',
            connectionId: connection.id,
            externalAccountId: 'someone-else',
            accessToken: 'wrong-account-token',
          })
        ),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'account_mismatch'
    )

    // Revoked + upgrade: documented choice — refuse, reconnect instead.
    await harness.connections.disconnect(actorFor(user), connection.id)
    await expectRejects(
      () =>
        harness.connections.completeOAuth(
          actorFor(user),
          connectInput({
            intent: 'upgrade',
            connectionId: connection.id,
            grantedScopes: ['mail.send', 'mail.modify'],
          })
        ),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException && error.reason === 'connection_revoked'
    )
    const revokedRow = await Connection.findOrFail(connection.id)
    assert.equal(revokedRow.status, 'revoked')
  })

  test('K062-R7: transient refresh failure is retryable — no stopped state, no cascade', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-transient@test.local')
    await configureStub(harness, user)
    const connection = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ accessExpiresAt: new Date(Date.now() - 1000) })
    )
    const { task } = await makeTaskWithStep(user, connection.id)

    harness.transport.refreshOutcome = new ConnectorRefreshError(
      'token refresh failed with status 503',
      { transient: true, status: 503 }
    )
    await expectRejects(
      () => harness.connections.getUsableAccessToken(actorFor(user), connection.id),
      (error: unknown) =>
        error instanceof InvalidConnectionRequestException &&
        error.reason === 'token_refresh_failed'
    )
    const transientRow = await Connection.findOrFail(connection.id)
    assert.equal(transientRow.status, 'active', 'transient failure must not stop the link')
    const transientTaskRow = await Task.findOrFail(task.id)
    assert.equal(transientTaskRow.status, 'queued', 'no pause cascade on transient')
    assert.notInclude(await activityActions(user.id), 'connection.stopped')
  })

  test('K062-R11: duplicate labels are ambiguous; exact id beats a label match', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const user = await createUser('k062-duplabel@test.local')
    await configureStub(harness, user)
    const first = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ label: 'dup@example.com' })
    )
    const second = await harness.connections.completeOAuth(
      actorFor(user),
      connectInput({ externalAccountId: 'ext-acct-2', label: 'dup@example.com' })
    )

    await expectRejects(
      () =>
        harness.gate.resolveConnectionForTool({
          userId: user.id,
          connector: 'stubmail',
          reference: 'dup@example.com',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException &&
        error.gateCode === 'ambiguous_connection' &&
        error.candidates.length === 2
    )

    // Point first's label at second's id: resolving by that string
    // must pick second (exact id wins over the label match).
    const repo = new ConnectionRepository()
    await repo.update(user.id, first.id, { label: second.id })
    const picked = await harness.gate.resolveConnectionForTool({
      userId: user.id,
      connector: 'stubmail',
      reference: second.id,
    })
    assert.equal(picked.id, second.id)
  })

  test('K062-R12: gated runner tool with no resolvable connection never executes', async ({
    assert,
    cleanup,
  }) => {
    const user = await createUser('k062-noconn@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const task = await Task.create({
      userId: user.id,
      conversationId: conversation.id,
      title: 'Send without a link',
      status: 'queued',
      pausedReason: null,
      plan: { source: 'planner', steps: [{ index: 0, kind: 'tool' }] },
      unitsSpent: '0',
      startedAt: null,
      finishedAt: null,
    })
    const step = await TaskStep.create({
      userId: user.id,
      taskId: task.id,
      seq: 1,
      kind: 'tool',
      toolName: 'send_gated',
      sensitive: false,
      connectionId: null,
      input: {},
      output: null,
      status: 'pending',
      idempotencyKey: null,
      attempt: 1,
      error: null,
      dependsOn: [],
    })

    let executed = false
    const registry = new AssistantToolRegistry()
    registry.register({
      name: 'send_gated',
      category: 'gmail',
      description: 'fake gated sender',
      sensitive: false,
      execution: 'inline',
      connectionPermission: 'send',
      parametersSchema: { type: 'object', properties: {}, additionalProperties: false },
      parametersValidator: vine.create({}),
      async execute() {
        executed = true
        return { sent: true }
      },
    })
    app.container.swap(AssistantToolRegistry, () => registry)
    cleanup(() => app.container.restore(AssistantToolRegistry))

    const runner = await app.container.make(TaskRunnerService)
    const outcome = await runner.dispatchTask(task.id)
    assert.equal(outcome, 'paused_resource')
    assert.isFalse(executed)
    const parked = await TaskStep.findOrFail(step.id)
    assert.equal(parked.error, 'connection_required')
    const pausedReasonRow = await Task.findOrFail(task.id)
    assert.equal(pausedReasonRow.pausedReason, 'connection')
  })

  test('K062-R13: callback negatives — denied, state mismatch, missing code, replayed state', async ({
    assert,
    cleanup,
    client,
  }) => {
    const fakeTransport = new FakeTransport()
    app.container.swap(ConnectorOAuthTransport, () => fakeTransport)
    cleanup(() => app.container.restore(ConnectorOAuthTransport))
    const user = await createUser('k062-negatives@test.local')
    const admin = await createUser('k062-negatives-admin@test.local')
    const harness = await makeHarness()
    await configureStub(harness, admin)
    const credentials = await app.container.make(ConnectorCredentialsService)
    await credentials.saveFromAdmin({ userId: admin.id, via: 'admin' }, 'gmail', {
      clientId: 'gid-1',
      clientSecret: 'gsecret-1',
    })
    const session = await authSessionFor(user)
    const state = {
      userId: user.id,
      connector: 'gmail',
      intent: 'connect',
      connectionId: null,
      requestedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    }

    for (const mode of ['deny', 'mismatch', 'throwOnUser'] as const) {
      fakeTransport.deny = mode === 'deny'
      fakeTransport.mismatch = mode === 'mismatch'
      fakeTransport.throwOnUser = mode === 'throwOnUser'
      const response = await client
        .get('/connections/gmail/callback')
        .withSession({ ...session, connector_oauth_state: { ...state } })
        .redirects(0)
      response.assertStatus(302)
      assert.lengthOf(
        await Connection.query().where('user_id', user.id),
        0,
        `${mode}: no connection row created`
      )
    }

    // Replay: a first successful callback consumes the state; the
    // same callback again creates nothing new.
    fakeTransport.deny = false
    fakeTransport.mismatch = false
    fakeTransport.throwOnUser = false
    const first = await client
      .get('/connections/gmail/callback')
      .withSession({ ...session, connector_oauth_state: { ...state } })
      .redirects(0)
    first.assertStatus(302)
    assert.lengthOf(await Connection.query().where('user_id', user.id), 1)
    const replay = await client
      .get('/connections/gmail/callback')
      .withSession({ ...session, connector_oauth_state: { ...state } })
      .redirects(0)
    replay.assertStatus(302)
    // The seeded session above replays the state object, so assert
    // the service-level invariant instead: same external account
    // twice is refused (already_connected) — still exactly one row.
    assert.lengthOf(await Connection.query().where('user_id', user.id), 1)
  })

  test('isolation: another user’s connection is invisible and unusable (existence hiding)', async ({
    assert,
  }) => {
    const harness = await makeHarness()
    const owner = await createUser('k062-isolation@test.local')
    const stranger = await createUser('k062-isolation-other@test.local')
    await configureStub(harness, owner)
    const connection = await harness.connections.completeOAuth(actorFor(owner), connectInput())

    await expectRejects(
      () => harness.connections.getForUser(actorFor(stranger), connection.id),
      (error: unknown) => error instanceof Error && /Connection not found/.test(error.message)
    )
    await expectRejects(
      () =>
        harness.gate.assertUsable({
          userId: stranger.id,
          connectionId: connection.id,
          permission: 'read',
        }),
      (error: unknown) =>
        error instanceof ConnectorGateException && error.gateCode === 'connection_stopped'
    )
    assert.lengthOf(await harness.connections.listConnections(actorFor(stranger)), 0)
  })
})
