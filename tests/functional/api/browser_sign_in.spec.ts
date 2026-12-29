import { createHash, randomBytes } from 'node:crypto'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import redis from '@adonisjs/redis/services/main'
import User from '#models/user'
import AccountService from '#services/account/account_service'
import DeviceService from '#services/account/device_service'
import PasskeyService from '#services/account/passkey_service'
import TwoFactorService from '#services/account/two_factor_service'
import { api } from '#tests/helpers/api'
import { FakeAuthenticator, registerViaService } from '#tests/helpers/passkey'

const PASSWORD = 'secret-password'
const EXCHANGE = '/api/v1/auth/browser/exchange'

function createUser(email: string, extra: Partial<User> = {}): Promise<User> {
  return User.create({
    fullName: 'Browser User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
    ...extra,
  })
}

/** What the app keeps, and the query it opens the browser with. */
function appRequest() {
  const codeVerifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const query = {
    state,
    code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
    code_challenge_method: 'S256',
  }
  return { codeVerifier, state, query, url: `/app/authorize?${new URLSearchParams(query)}` }
}

async function siteSession(user: User, extra: Record<string, unknown> = {}) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, reauthenticatedAt: Date.now(), ...extra }
}

async function activeDevices(user: User) {
  const service = await app.container.make(DeviceService)
  return service.listActiveForUser(user.id)
}

/** Presses "Continue to the app" and reads the address the page opens. */
async function approve(client: ApiClient, session: Record<string, any>, query: object) {
  const response = await client
    .post('/app/authorize')
    .withSession(session)
    .form(query)
    .withCsrfToken()
    .redirects(0)
  response.assertStatus(302)
  return new URL(String(response.flashMessage('appCallbackUrl')))
}

test.group('API browser sign-in (K096, T109 API-20)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC2: a signed-out visitor signs in with a Passkey, comes back, and the app gets a token (ACC-09)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('browser-passkey@test.local')
    const authenticator = new FakeAuthenticator()
    await registerViaService(await app.container.make(PasskeyService), user, authenticator)
    const request = appRequest()

    const opened = await client.get(request.url).redirects(0)
    opened.assertStatus(302)
    assert.match(opened.header('location')!, /^\/login(\?|$)/)

    const kept = { returnAfterSignIn: opened.session('returnAfterSignIn') }
    const options = await client
      .post('/login/passkey/options')
      .withSession(kept)
      .withCsrfToken()
      .redirects(0)
    const verified = await client
      .post('/login/passkey/verify')
      .withSession({
        ...kept,
        'passkeyCeremony:authentication': options.session('passkeyCeremony:authentication'),
      })
      .json({ response: authenticator.getAssertion({ challenge: options.body().challenge }) })
      .withCsrfToken()
      .redirects(0)
    assert.deepEqual(verified.body(), { ok: true, returnTo: request.url })

    const session = {
      ...kept,
      auth_web: verified.session('auth_web'),
      deviceId: verified.session('deviceId'),
      reauthenticatedAt: verified.session('reauthenticatedAt'),
    }
    const page = await client.get(request.url).withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('auth/authorize_app')
    assert.equal(page.inertiaProps.email, user.email)
    assert.isNull(page.inertiaProps.callbackUrl)
    assert.isUndefined(page.session('returnAfterSignIn'))

    const callback = await approve(client, session, request.query)
    assert.equal(
      `${callback.protocol}//${callback.host}${callback.pathname}`,
      'agento://auth/callback'
    )
    assert.equal(callback.searchParams.get('state'), request.state)

    const code = callback.searchParams.get('code')!
    const signedIn = await api(client, 'post', EXCHANGE, {
      json: { code, codeVerifier: request.codeVerifier },
      headers: { 'x-agento-client': 'app/1.0.0; os=linux' },
    })
    signedIn.assertStatus(200)
    const { token } = signedIn.body().data
    const me = await api(client, 'get', '/api/v1/me', { token })
    assert.equal(me.body().data.user.id, user.id)
    const devices = await activeDevices(user)
    assert.include(
      devices.map((device) => device.deviceLabel),
      'Agento App · Linux'
    )

    const again = await api(client, 'post', EXCHANGE, {
      json: { code, codeVerifier: request.codeVerifier },
    })
    assert.equal(again.body().errors[0].code, 'SIGN_IN_CODE_EXPIRED')
  })

  test('AC2: password, 2FA and new terms also lead back; other sign-ins go to the dashboard', async ({
    assert,
    client,
    swap,
  }) => {
    const user = await createUser('browser-return@test.local')
    const request = appRequest()
    const opened = await client.get(request.url).redirects(0)
    const kept = { returnAfterSignIn: opened.session('returnAfterSignIn') }
    const signIn = (session: Record<string, any>, headers: Record<string, string> = {}) =>
      client
        .post('/login')
        .withSession(session)
        .headers(headers)
        .form({ email: user.email, password: PASSWORD })
        .withCsrfToken()
        .redirects(0)

    const password = await signIn(kept)
    password.assertHeader('location', request.url)
    // An Inertia visit gets a full page load, which can leave the site.
    const inertia = await signIn(kept, { 'x-inertia': 'true' })
    inertia.assertStatus(409)
    inertia.assertHeader('x-inertia-location', request.url)

    const plain = await signIn({})
    plain.assertHeader('location', '/dashboard')
    const old = await signIn({
      returnAfterSignIn: { path: request.url, expiresAt: Date.now() - 1 },
    })
    old.assertHeader('location', '/dashboard')
    // An address in the query is never used.
    const injected = await client
      .post('/login?returnAfterSignIn=https://evil.test&next=//evil.test')
      .form({ email: user.email, password: PASSWORD, returnAfterSignIn: 'https://evil.test' })
      .withCsrfToken()
      .redirects(0)
    assert.equal(injected.header('location')!.split('?')[0], '/dashboard')

    const twoFactor = await app.container.make(TwoFactorService)
    const actor = { userId: user.id, via: 'dashboard' as const }
    const setup = await twoFactor.beginSetup(actor, Date.now())
    const { recoveryCodes } = await twoFactor.confirmSetup(
      actor,
      TOTP.generate({ secret: setup.manualSecret }),
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 60_000
    )
    await limiter.clear()
    const challenged = await signIn(kept)
    challenged.assertHeader('location', '/login/2fa')
    const second = await client
      .post('/login/2fa')
      .withSession({
        ...kept,
        pending2faUserId: challenged.session('pending2faUserId'),
        pending2faExpiresAt: challenged.session('pending2faExpiresAt'),
      })
      .form({ code: recoveryCodes[0] })
      .withCsrfToken()
      .redirects(0)
    second.assertHeader('location', request.url)

    const accounts = await app.container.make(AccountService)
    accounts.needsTermsReacceptance = async () => ({ required: true }) as never
    accounts.acceptCurrentTerms = async () => undefined as never
    swap(AccountService, accounts)
    const session = await siteSession(user)
    const blocked = await client.get(request.url).withSession(session).redirects(0)
    assert.notEqual(blocked.header('location'), undefined)
    const accepted = await client
      .post('/terms/accept')
      .withSession({ ...session, returnAfterSignIn: blocked.session('returnAfterSignIn') })
      .withCsrfToken()
      .redirects(0)
    accepted.assertHeader('location', request.url)
  })

  test('AC3: a wrong verifier, an old code and a suspended account create no token', async ({
    assert,
    client,
  }) => {
    const user = await createUser('browser-refused@test.local')
    const session = await siteSession(user)
    const newCode = async () => {
      const request = appRequest()
      const callback = await approve(client, session, request.query)
      return { code: callback.searchParams.get('code')!, codeVerifier: request.codeVerifier }
    }
    const refuse = async (json: object, expected: string) => {
      const response = await api(client, 'post', EXCHANGE, { json })
      assert.equal(response.body().errors[0].code, expected)
    }

    const wrong = await newCode()
    await refuse({ ...wrong, codeVerifier: appRequest().codeVerifier }, 'SIGN_IN_CODE_EXPIRED')
    // The wrong try spent the code.
    await refuse(wrong, 'SIGN_IN_CODE_EXPIRED')

    const old = await newCode()
    const keys = await redis.keys('*browser_sign_in*')
    const key = keys.find((name) => name.endsWith(old.code))!
    assert.isAtMost(await redis.ttl(key), 300)
    assert.isAbove(await redis.ttl(key), 0)
    await redis.del(key)
    await refuse(old, 'SIGN_IN_CODE_EXPIRED')

    const suspended = await newCode()
    await User.query().where('id', user.id).update({ status: 'suspended' })
    await refuse(suspended, 'ACCOUNT_SUSPENDED')
    const devices = await activeDevices(user)
    assert.lengthOf(devices, 1)
  })

  test('AC4/AC5/AC6: no PKCE, no button or no CSRF means no code, and the address is fixed', async ({
    assert,
    client,
  }) => {
    const user = await createUser('browser-strict@test.local')
    const session = await siteSession(user)
    const { query } = appRequest()
    const withoutPkce = { state: query.state, code_challenge_method: 'S256' }
    const codes = () => redis.keys('*browser_sign_in*')
    const before = await codes()

    for (const bad of [
      withoutPkce,
      { ...query, code_challenge_method: 'plain' },
      { ...query, state: 'short' },
    ]) {
      const page = await client
        .get(`/app/authorize?${new URLSearchParams(bad)}`)
        .withSession(session)
        .withInertia()
      page.assertStatus(422)
      assert.isNull(page.inertiaProps.request)
      const post = await client
        .post('/app/authorize')
        .withSession(session)
        .form(bad)
        .withCsrfToken()
        .redirects(0)
      assert.isUndefined(post.flashMessage('appCallbackUrl'))
    }

    await client
      .get(`/app/authorize?${new URLSearchParams(query)}`)
      .withSession(session)
      .withInertia()
    const noCsrf = await client.post('/app/authorize').withSession(session).form(query).redirects(0)
    assert.isUndefined(noCsrf.flashMessage('appCallbackUrl'))
    assert.sameMembers(await codes(), before)

    const callback = await approve(client, session, {
      ...query,
      redirect_uri: 'https://evil.test',
      callbackUrl: 'https://evil.test',
    })
    assert.equal(callback.protocol, 'agento:')
  })

  test('an old site session does not confirm the identity in the app (IAM-14)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('browser-stale@test.local')
    const { default: ApiSignInService } = await import('#services/account/api_sign_in_service')
    const { default: ReauthService } = await import('#services/account/reauth_service')
    const signIn = await app.container.make(ApiSignInService)
    const reauth = await app.container.make(ReauthService)
    const devices = await app.container.make(DeviceService)

    for (const [minutesAgo, fresh] of [
      [1, true],
      [16, false],
    ] as const) {
      const session = await siteSession(user, {
        reauthenticatedAt: Date.now() - minutesAgo * 60_000,
      })
      const request = appRequest()
      const callback = await approve(client, session, request.query)
      await api(client, 'post', EXCHANGE, {
        json: { code: callback.searchParams.get('code'), codeVerifier: request.codeVerifier },
        headers: { 'x-agento-client': 'app/1.0.0; os=linux' },
      })
      const active = await devices.listActiveForUser(user.id)
      const device = active.find(({ deviceLabel }) => deviceLabel.startsWith('Agento App'))!
      assert.equal(reauth.isFresh(await signIn.reauthenticatedAt(device.id)), fresh)
      await devices.revokeOtherDevices({ userId: user.id, via: 'dashboard' }, null)
    }
  })
})
