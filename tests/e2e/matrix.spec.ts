import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import User from '#models/user'
import limiter from '@adonisjs/limiter/services/main'
import ApprovalService from '#services/approvals/approval_service'
import UserSecretService from '#services/secrets/user_secret_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import { contractRoutes, type Method } from '#tests/helpers/api'
import { AppClient } from './app_client.js'
import { address, admin, person, PASSWORD } from './people.js'
import { Stack } from './stack.js'

const stack = new Stack()

/** Endpoints that work before signing in. */
const PUBLIC = [
  'GET /instance',
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/login/2fa',
  'POST /auth/browser/exchange',
  'POST /auth/forgot-password',
]
/** Endpoints a signed-in account can use in any state. */
const ANY_STATE = ['GET /me', 'POST /auth/logout', 'POST /account/reopen']
/** Endpoints an account that has not accepted the new terms can use. */
const BEFORE_TERMS = [
  ...ANY_STATE,
  'POST /auth/verify-email/resend',
  'POST /auth/reauth',
  'GET /terms',
  'POST /terms/accept',
  // Setting up a mandatory second factor comes before the terms, as on the site.
  'GET /settings',
  'POST /settings/security/2fa/setup',
  'POST /settings/security/2fa/confirm',
]

const PRIVATE = contractRoutes().filter((route) => !PUBLIC.includes(route))

/** A valid body, where the endpoint reads it before it looks for the row. */
const BODIES: Record<string, object> = {
  'POST /conversations/{id}/messages': { text: 'hi', clientMessageId: randomUUID() },
  'PUT /conversations/{id}/thinking': { level: 'high' },
  'POST /approvals/{id}/decide': { decision: 'approve' },
  'PATCH /goals/{id}': { title: 'x' },
  'PATCH /reminders/{id}': { body: 'x' },
  'POST /reminders/{id}/snooze': { minutes: 10 },
  'POST /monitors/{id}/extend': { days: 7 },
  'POST /ideas/{id}/snooze': { choice: 'week' },
  'POST /tasks/{id}/request-approval': { stepId: randomUUID() },
  'POST /vault/locations/{id}/disconnect': { mode: 'abandon' },
  'PATCH /memories/{id}': { content: 'x' },
  'POST /memory-imports/{id}/select': { indexes: [0] },
  'PATCH /vault/files/{id}': { name: 'x' },
  'POST /vault/files/{id}/move': { folderId: null },
  'POST /vault/files/{id}/transfer': { locationId: randomUUID() },
  'PATCH /vault/folders/{id}': { name: 'x' },
  'POST /vault/folders/{id}/move': { parentId: null },
  'PATCH /spaces/{id}': { name: 'x' },
  'POST /spaces/{id}/items': { itemType: 'task', itemId: randomUUID() },
  'POST /spaces/{id}/items/remove': { itemType: 'task', itemId: randomUUID() },
  'PATCH /connections/{id}/access-level': { accessLevel: 'read' },
  'POST /connections/{id}/permissions': { permission: 'read' },
  'DELETE /connections/{id}/permissions': { permission: 'read' },
  'PATCH /settings/secrets/{id}': { value: 'x' },
  'POST /settings/assistant/welcome/drafts/{id}': { soul: 'x', style: 'x' },
  'POST /screen-control/commands/{id}/result': { status: 'done' },
}

function split(route: string, id: string = randomUUID()) {
  const [method, path] = route.split(' ')
  return {
    method: method.toLowerCase() as Method,
    path: path
      .replace('{id}', id)
      .replace('{connector}', 'gmail')
      .replace('{kind}', 'soul')
      .replace('{token}', 'x'.repeat(43)),
  }
}

/** Every route whose answer is not the wanted one, so one run names them all. */
async function unexpected(
  routes: string[],
  call: (route: string) => Promise<string>,
  wanted: string
): Promise<string[]> {
  const wrong: string[] = []
  for (const route of routes) {
    const answer = await call(route)
    if (answer !== wanted) wrong.push(`${route}: ${answer}`)
  }
  return wrong
}

test.group('E2E matrix over the contract (K103)', (group) => {
  group.setup(async () => {
    await admin()
    await stack.start()
    return () => stack.close()
  })

  const askAs = (client: AppClient) => async (route: string) => {
    const { method, path } = split(route)
    const { status, code } = await client.request(method, path)
    return `${status} ${code}`
  }

  test('no token, and a site session, are refused everywhere', async ({ assert }) => {
    const refused = '401 E_UNAUTHORIZED_ACCESS'
    assert.isAbove(PRIVATE.length, 100)
    assert.isEmpty(await unexpected(PRIVATE, askAs(new AppClient(stack.url)), refused))

    await person(stack, 'cookie')
    const login = await fetch(`${stack.url}/login`, { headers: { 'x-inertia': 'true' } })
    const cookies = (response: Response) =>
      response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; ')
    const before = cookies(login)
    const signedIn = await fetch(`${stack.url}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'cookie': before,
        'x-xsrf-token': decodeURIComponent(/XSRF-TOKEN=([^;]+)/.exec(before)![1]),
      },
      body: new URLSearchParams({ email: address('cookie'), password: PASSWORD }),
    })
    const cookie = cookies(signedIn)
    const site = await fetch(`${stack.url}/settings/account`, {
      headers: { cookie },
      redirect: 'manual',
    })
    assert.notMatch(site.headers.get('location') ?? '', /login/, 'the cookie works on the site')
    const withCookie = async (route: string) => {
      const { method, path } = split(route)
      const response = await fetch(`${stack.url}/api/v1${path}`, {
        method: method.toUpperCase(),
        headers: { cookie, accept: 'application/json' },
      })
      const { errors } = (await response.json()) as { errors: { code: string }[] }
      return `${response.status} ${errors[0].code}`
    }
    assert.isEmpty(await unexpected(PRIVATE, withCookie, refused))
  })

  test("another user's rows are not found on any endpoint with an id", async ({ assert }) => {
    const owner = await person(stack, 'owner')
    const stranger = await person(stack, 'stranger')
    await stranger.ok('post', '/auth/reauth', { password: PASSWORD })
    const actor = { userId: owner.userId, via: 'app' as const }

    const { categories } = await owner.ok('get', '/tasks')
    const goal = await owner.ok('post', '/goals', { categoryId: categories[0].id, title: 'Run' })
    await owner.ok('post', '/reminders', { body: 'Drink', recurrence: 'FREQ=DAILY' })
    const { reminders } = await owner.ok('get', '/schedule')
    const space = await owner.ok('post', '/spaces', { name: 'Home' })
    const folder = await owner.ok('post', '/vault/folders', { name: 'Papers' })
    const secrets = await app.container.make(UserSecretService)
    const secret = await secrets.create(actor, {
      label: 'Weather',
      kind: 'api_key',
      allowedHost: 'api.example.com',
      value: 'x',
    })
    const approvals = await app.container.make(ApprovalService)
    const standing = await approvals.createStandingApproval(actor, {
      actionType: 'send_email',
      counterparty: 'a@example.test',
      amountCapMinor: null,
      currency: null,
      expiresInDays: null,
    })
    const { devices } = await owner.ok('get', '/settings/security')
    // The rest have no row to borrow here; each has its own test with one (K097 to K102).
    const owned: Record<string, string> = {
      conversations: await owner.mainConversation(),
      goals: goal.id,
      reminders: reminders[0].id,
      spaces: space.id,
      folders: folder.id,
      secrets: secret.id,
      approvals: standing.id,
      devices: devices[0].id,
    }

    const foreign = async (route: string) => {
      const resource = /(\w+)\/\{id\}/.exec(route)![1]
      const { method, path } = split(route, owned[resource])
      const isUpload = route === 'POST /conversations/{id}/files'
      const body = isUpload ? new FormData() : BODIES[route]
      if (body instanceof FormData) {
        body.set('file', new File(['hello'], 'a.txt', { type: 'text/plain' }))
        body.set('clientMessageId', randomUUID())
      }
      const { status, code } = await stranger.request(method, path, body)
      return status === 404 ? '404' : `${status} ${code}`
    }
    const withId = PRIVATE.filter((route) => route.includes('{id}'))
    assert.isAbove(withId.length, 40)
    // Resuming a move that is not there is "nothing to resume", as on the site.
    const known = ['POST /vault/transfers/{id}/resume: 422 VAULT_INVALID_OPERATION']
    assert.sameMembers(await unexpected(withId, foreign, '404'), known)
  })

  test('a closed account and one with new terms get their code everywhere', async ({ assert }) => {
    const closed = await person(stack, 'closed')
    await User.query().where('id', closed.userId).update({ status: 'closed' })
    const blocked = PRIVATE.filter((route) => !ANY_STATE.includes(route))
    assert.isEmpty(await unexpected(blocked, askAs(closed), '403 ACCOUNT_CLOSED'))

    const pending = await person(stack, 'terms')
    const legal = await app.container.make(LegalSettingsService)
    const settings = {
      minimumAge: 18,
      termsVersion: randomUUID(),
      termsUrl: 'https://example.test/terms',
      privacyUrl: 'https://example.test/privacy',
      changeSummary: { ar: 'ملخص', en: 'Summary' },
    }
    const actor = await admin()
    await legal.saveSettings(actor, { ...settings, requireTerms: true })
    try {
      const waiting = PRIVATE.filter((route) => !BEFORE_TERMS.includes(route))
      const answers = await unexpected(waiting, askAs(pending), '403 TERMS_ACCEPTANCE_REQUIRED')
      assert.isEmpty(answers)
      await limiter.clear()
      await pending.ok('post', '/terms/accept')
      const accepted = await pending.request('get', '/conversations')
      assert.equal(accepted.status, 200)
    } finally {
      await legal.saveSettings(actor, { ...settings, requireTerms: false })
    }
  })
})
