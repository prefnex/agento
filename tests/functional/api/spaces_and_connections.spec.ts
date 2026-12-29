import type { ApiClient, ApiResponse } from '@japa/api-client'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { ConnectorRegistry, type ConnectorDefinition } from '#contracts/connector'
import { ConnectorOAuthTransport } from '#contracts/connector_oauth_transport'
import StaticConnectorRegistry from '#integrations/connectors/connector_registry'
import Connection from '#models/connection'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import type { Actor } from '#services/actor'
import ConnectionService from '#services/connections/connection_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import SpaceService from '#services/spaces/space_service'
import GoalService from '#services/tasks/goal_service'
import { api, apiSignIn } from '#tests/helpers/api'

const V1 = '/api/v1'
const PROVIDER_TOKENS = ['provider-access-token', 'provider-refresh-token', 'stub-client-secret']

const CONNECTOR: ConnectorDefinition = {
  id: 'stubmail',
  category: 'email',
  displayNameKey: 'connections.connectors.gmail.name',
  allyDriver: 'stub',
  readScopes: ['mail.read'],
  writeScopes: ['mail.send'],
  readPermissions: ['read'],
  writePermissions: ['send'],
  permissionScopes: { read: ['mail.read'], send: ['mail.send'] },
  allowedHost: 'mail.example.com',
  supportsRefresh: true,
  envClientIdKeys: [],
  envClientSecretKeys: [],
  tools: [],
}

/** The provider's page: agrees at once to whatever is asked. */
class FakeProvider extends ConnectorOAuthTransport {
  asked: string[] = []

  createDriver(ctx: HttpContext) {
    const request = {
      scopes: (values: string[]) => {
        this.asked = values
        return request
      },
      param: () => request,
    }
    return {
      redirect: async (configure: (value: typeof request) => void) => {
        configure(request)
        ctx.response.redirect('https://provider.example/authorize')
      },
      accessDenied: () => false,
      stateMisMatch: () => false,
      hasError: () => false,
      user: async () => ({
        id: 'external-1',
        email: 'me@example.com',
        token: {
          token: PROVIDER_TOKENS[0],
          refreshToken: PROVIDER_TOKENS[1],
          expiresIn: 3600,
          scope: this.asked.join(' '),
        },
      }),
    } as never
  }

  async refreshAccessToken(): Promise<never> {
    throw new Error('not used')
  }
}

async function signedIn(email: string) {
  const user = await User.create({
    fullName: 'App User',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    locale: 'en',
  })
  const { token } = await apiSignIn(user)
  const actor: Actor = { userId: user.id, via: 'app' }
  return { user, token, actor }
}

async function siteSession(user: User) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function connected({ actor }: Awaited<ReturnType<typeof signedIn>>): Promise<Connection> {
  const connections = await app.container.make(ConnectionService)
  return connections.completeOAuth(actor, {
    connector: CONNECTOR.id,
    intent: 'connect',
    externalAccountId: 'external-1',
    label: 'me@example.com',
    accessToken: PROVIDER_TOKENS[0],
    refreshToken: PROVIDER_TOKENS[1],
    accessExpiresAt: null,
    grantedScopes: CONNECTOR.readScopes,
  })
}

async function dataOf(answer: Promise<ApiResponse>) {
  const response = await answer
  return response.body().data
}

/** Follows the returned address through the provider's page as a signed-in browser. */
async function throughBrowser(
  client: ApiClient,
  url: string,
  session: Record<string, string | number>
): Promise<ApiResponse> {
  const { pathname, search } = new URL(url)
  const started = await client.get(`${pathname}${search}`).withSession(session).redirects(0)
  if (!started.header('location')?.startsWith('https://provider.example/authorize')) {
    throw new Error(`not sent to the provider: ${started.header('location')}`)
  }
  return client
    .get(`/connections/${CONNECTOR.id}/callback`)
    .withSession({ ...session, connector_oauth_state: started.session('connector_oauth_state') })
    .redirects(0)
}

test.group('API spaces and connections (K101)', (group) => {
  let provider: FakeProvider
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    provider = new FakeProvider()
    app.container.swap(ConnectorRegistry, () => new StaticConnectorRegistry([CONNECTOR]))
    app.container.swap(ConnectorOAuthTransport, () => provider)
    const admin = await User.create({
      email: 'connector-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const credentials = await app.container.make(ConnectorCredentialsService)
    await credentials.saveFromAdmin({ userId: admin.id, via: 'admin' }, CONNECTOR.id, {
      clientId: 'stub-client-id',
      clientSecret: PROVIDER_TOKENS[2],
    })
    return () => {
      app.container.restore(ConnectorRegistry)
      app.container.restore(ConnectorOAuthTransport)
    }
  })

  test('a space made in the app shows on the site, and its new side chat takes a message (SPC-03)', async ({
    assert,
    client,
  }) => {
    const { user, token, actor } = await signedIn('api-spaces@test.local')
    const goals = await app.container.make(GoalService)
    const goal = await goals.createGoal(actor, { categoryKey: 'health', title: 'Learn Spanish' })
    const { id } = await dataOf(
      api(client, 'post', `${V1}/spaces`, { token, json: { name: 'Travel' } })
    )
    const item = { itemType: 'goal', itemId: goal.id }
    const added = await api(client, 'post', `${V1}/spaces/${id}/items`, { token, json: item })
    added.assertStatus(204)
    const { conversationId } = await dataOf(
      api(client, 'post', `${V1}/spaces/${id}/chats`, { token })
    )

    const onSite = await client
      .get(`/spaces/${id}`)
      .withSession(await siteSession(user))
      .withInertia()
    const shown = onSite.inertiaProps.space as { name: string; items: { itemId: string }[] }
    assert.equal(shown.name, 'Travel')
    assert.sameMembers(
      shown.items.map(({ itemId }) => itemId),
      [goal.id, conversationId]
    )
    const sent = await api(client, 'post', `${V1}/conversations/${conversationId}/messages`, {
      token,
      json: { text: 'Where to?', clientMessageId: '01890000-0000-7000-8000-000000000001' },
    })
    assert.isBelow(sent.status(), 300, JSON.stringify(sent.body()))

    const renamed = await api(client, 'patch', `${V1}/spaces/${id}`, {
      token,
      json: { name: 'Trips', description: 'Summer' },
    })
    renamed.assertStatus(204)
    const removed = await api(client, 'post', `${V1}/spaces/${id}/items/remove`, {
      token,
      json: item,
    })
    removed.assertStatus(204)
    const screen = await dataOf(api(client, 'get', `${V1}/spaces/${id}`, { token }))
    assert.include(screen.space, { name: 'Trips', description: 'Summer', itemCount: 1 })
    // The new side chat is in the space already, so it is not offered again.
    assert.notInclude(
      screen.candidates.map((candidate: { itemId: string }) => candidate.itemId),
      conversationId
    )
    const deleted = await api(client, 'delete', `${V1}/spaces/${id}`, { token })
    deleted.assertStatus(204)
    assert.isEmpty(await dataOf(api(client, 'get', `${V1}/spaces`, { token })))
  })

  test("the returned address leads through login, and connects the browser's own user (API-21)", async ({
    assert,
    client,
  }) => {
    const { user, token } = await signedIn('api-connect@test.local')
    const { user: other } = await signedIn('api-connect-other@test.local')
    const { url } = await dataOf(
      api(client, 'post', `${V1}/connections/stubmail/browser-url`, {
        token,
        json: { intent: 'connect' },
      })
    )
    assert.notInclude(url, token)

    const { pathname, search } = new URL(url)
    const signedOut = await client.get(`${pathname}${search}`).redirects(0)
    assert.match(signedOut.header('location')!, /^\/login(\?|$)/)
    const login = await client
      .post('/login')
      .withSession({ returnAfterSignIn: signedOut.session('returnAfterSignIn') })
      .withCsrfToken()
      .form({ email: user.email, password: 'secret-password' })
      .redirects(0)
    login.assertHeader('location', `${pathname}${search}`)

    await throughBrowser(client, url, await siteSession(other))
    assert.lengthOf(await Connection.query().where('userId', other.id), 1)
    assert.isEmpty(await Connection.query().where('userId', user.id))

    await throughBrowser(client, url, {
      auth_web: login.session('auth_web'),
      deviceId: login.session('deviceId'),
    })
    const { connections } = await dataOf(api(client, 'get', `${V1}/connections`, { token }))
    assert.lengthOf(connections, 1)
    assert.include(connections[0], { label: 'me@example.com', accessLevel: 'read' })
  })

  test('raising access changes nothing before consent, and lowering applies now (INT-11)', async ({
    assert,
    client,
  }) => {
    const account = await signedIn('api-access@test.local')
    const { token } = account
    const { id } = await connected(account)
    const level = async () => {
      const { accessLevel } = await Connection.findOrFail(id)
      return accessLevel
    }
    const setLevel = (accessLevel: string) =>
      api(client, 'patch', `${V1}/connections/${id}/access-level`, { token, json: { accessLevel } })

    const direct = await setLevel('write')
    const [error] = direct.body().errors
    assert.include(error, { code: 'INVALID_CONNECTION_REQUEST', reason: 'invalid_access_level' })
    const { url } = await dataOf(
      api(client, 'post', `${V1}/connections/stubmail/browser-url`, {
        token,
        json: { intent: 'upgrade', connectionId: id },
      })
    )
    assert.equal(await level(), 'read')
    await throughBrowser(client, url, await siteSession(account.user))
    assert.deepEqual(provider.asked, ['mail.send'])
    assert.equal(await level(), 'write')
    const lowered = await setLevel('read')
    lowered.assertStatus(204)
    assert.equal(await level(), 'read')
  })

  test('a connection is managed, and no answer carries a provider token', async ({
    assert,
    client,
  }) => {
    const account = await signedIn('api-manage@test.local')
    const { token } = account
    const { id } = await connected(account)
    const answers: string[] = []
    const call = async (...[method, path, json]: Call) => {
      const response = await api(client, method, `${V1}/connections${path}`, { token, json })
      answers.push(response.text(), JSON.stringify(response.headers()))
      return response
    }

    const revoke = await call('delete', `/${id}/permissions`, { permission: 'read' })
    revoke.assertStatus(204)
    const before = await call('get', '')
    assert.isEmpty(before.body().data.connections[0].permissions)
    const grant = await call('post', `/${id}/permissions`, { permission: 'read' })
    grant.assertStatus(204)
    const notAllowed = await call('post', `/${id}/permissions`, { permission: 'send' })
    assert.equal(notAllowed.body().errors[0].reason, 'invalid_permission')
    const again = await call('post', '/stubmail/browser-url', {
      intent: 'reconnect',
      connectionId: id,
    })
    again.assertStatus(200)
    const same = await call('patch', `/${id}/access-level`, { accessLevel: 'read' })
    same.assertStatus(204)
    const unknown = await call('post', '/nothing/browser-url', { intent: 'connect' })
    assert.equal(unknown.body().errors[0].reason, 'unknown_connector')
    const gone = await call('post', `/${id}/disconnect`, { eraseMemories: true })
    assert.deepEqual(gone.body().data, { stoppedTasks: [], stoppedMonitors: [] })
    const after = await call('get', '')
    assert.equal(after.body().data.connections[0].status, 'revoked')

    const credentials = await app.container.make(ConnectorCredentialsService)
    await credentials.saveFromAdmin(account.actor, CONNECTOR.id, { clear: true })
    const notConfigured = await call('post', '/stubmail/browser-url', { intent: 'connect' })
    assert.equal(notConfigured.body().errors[0].reason, 'connector_not_configured')

    for (const secret of PROVIDER_TOKENS) assert.notInclude(answers.join('\n'), secret)
  })

  test("another user's space or connection is not found, and bad input is named", async ({
    assert,
    client,
  }) => {
    const owner = await signedIn('api-sc-owner@test.local')
    const stranger = await signedIn('api-sc-stranger@test.local')
    const spaces = await app.container.make(SpaceService)
    const { id: spaceId } = await spaces.create(owner.actor, { name: 'Private' })
    const { id: connectionId } = await connected(owner)
    const item = { itemType: 'goal', itemId: spaceId }

    const foreign: Call[] = [
      ['get', `/spaces/${spaceId}`],
      ['patch', `/spaces/${spaceId}`, { name: 'x' }],
      ['delete', `/spaces/${spaceId}`],
      ['post', `/spaces/${spaceId}/items`, item],
      ['post', `/spaces/${spaceId}/items/remove`, item],
      ['post', `/spaces/${spaceId}/chats`],
      ['post', '/connections/stubmail/browser-url', { intent: 'upgrade', connectionId }],
      ['post', '/connections/stubmail/browser-url', { intent: 'reconnect', connectionId }],
      ['patch', `/connections/${connectionId}/access-level`, { accessLevel: 'read' }],
      ['post', `/connections/${connectionId}/disconnect`, {}],
      ['post', `/connections/${connectionId}/permissions`, { permission: 'read' }],
      ['delete', `/connections/${connectionId}/permissions`, { permission: 'read' }],
    ]
    for (const [method, path, json] of foreign) {
      const response = await api(client, method, `${V1}${path}`, { token: stranger.token, json })
      assert.equal(response.status(), 404, `${method} ${path}`)
    }

    const invalid: Call[] = [
      ['post', '/spaces', {}],
      ['patch', `/spaces/${spaceId}`, { name: 'x'.repeat(201) }],
      ['post', `/spaces/${spaceId}/items`, { itemType: 'nope', itemId: spaceId }],
      ['post', `/spaces/${spaceId}/items/remove`, {}],
      ['post', '/connections/stubmail/browser-url', { intent: 'nope' }],
      ['post', '/connections/stubmail/browser-url', { intent: 'upgrade' }],
      ['patch', `/connections/${connectionId}/access-level`, {}],
      ['post', `/connections/${connectionId}/disconnect`, { eraseMemories: 'yes' }],
      ['post', `/connections/${connectionId}/permissions`, {}],
      ['delete', `/connections/${connectionId}/permissions`, {}],
    ]
    for (const [method, path, json] of invalid) {
      const response = await api(client, method, `${V1}${path}`, { token: owner.token, json })
      assert.equal(response.status(), 422, `${method} ${path}`)
      assert.equal(response.body().errors[0].code, 'E_VALIDATION_ERROR', `${method} ${path}`)
    }
    const missing = await api(client, 'post', `${V1}/spaces/${spaceId}/items`, {
      token: owner.token,
      json: item,
    })
    assert.equal(missing.body().errors[0].reason, 'item_not_found')
  })
})

type Call = [method: 'get' | 'post' | 'patch' | 'delete', path: string, json?: object]
