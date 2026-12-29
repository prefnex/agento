import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import User from '#models/user'
import TotpRepository from '#repositories/account/totp_repository'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import ApiSignInService from '#services/account/api_sign_in_service'
import EmailVerificationService from '#services/account/email_verification_service'
import PasswordResetService from '#services/account/password_reset_service'
import ReauthService from '#services/account/reauth_service'
import TwoFactorService from '#services/account/two_factor_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import { api, apiSignIn, configureMail } from '#tests/helpers/api'

const PASSWORD = 'secret-password'
const ME = '/api/v1/me'
const SIGNUP = '/api/v1/auth/signup'
const LOGIN = '/api/v1/auth/login'
const LOGIN_2FA = '/api/v1/auth/login/2fa'
const LOGOUT = '/api/v1/auth/logout'
const RESEND = '/api/v1/auth/verify-email/resend'
const REAUTH = '/api/v1/auth/reauth'
const TERMS = '/api/v1/terms'
const ACCEPT = '/api/v1/terms/accept'
const REOPEN = '/api/v1/account/reopen'

function createUser(email: string, extra: Partial<User> = {}): Promise<User> {
  return User.create({
    fullName: 'App User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
    ...extra,
  })
}

function signupForm(email: string, extra: object = {}) {
  return {
    fullName: 'App User',
    email,
    password: PASSWORD,
    passwordConfirmation: PASSWORD,
    ageConfirmed: true,
    ...extra,
  }
}

/** Creates the admin and opens registration for everyone else. */
async function openRegistration(): Promise<{ userId: string; via: 'admin' }> {
  const admin = await createUser('auth-admin@test.local', { role: 'instance_admin' })
  const actor = { userId: admin.id, via: 'admin' as const }
  const settings = await app.container.make(RegistrationSettingsService)
  await settings.setOpen(actor, true)
  return actor
}

async function requireTerms(actor: { userId: string; via: 'admin' }): Promise<void> {
  const legal = await app.container.make(LegalSettingsService)
  await legal.saveSettings(actor, {
    minimumAge: 18,
    requireTerms: true,
    termsVersion: '2',
    termsUrl: 'https://example.test/terms',
    privacyUrl: 'https://example.test/privacy',
    changeSummary: { ar: 'ملخص', en: 'Summary' },
  })
}

async function code(client: ApiClient, method: 'get' | 'post', path: string, token: string) {
  const response = await api(client, method, path, { token })
  return response.status() < 400 ? response.status() : response.body().errors[0].code
}

test.group('API account and sign-in (K095, T109)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    await limiter.clear()
    return () => limiter.clear()
  })

  test('AC1: sign-up follows the site rules, each refusal with its own answer', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('auth-admin@test.local', { role: 'instance_admin' })
    const actor = { userId: admin.id, via: 'admin' as const }

    const closed = await api(client, 'post', SIGNUP, { json: signupForm('new@test.local') })
    closed.assertStatus(403)
    assert.equal(closed.body().errors[0].code, 'REGISTRATION_CLOSED')

    const settings = await app.container.make(RegistrationSettingsService)
    await settings.setOpen(actor, true)
    await requireTerms(actor)

    const invalid = await api(client, 'post', SIGNUP, {
      json: signupForm('new@test.local', { ageConfirmed: false }),
    })
    invalid.assertStatus(422)
    assert.sameMembers(
      invalid.body().errors.map((error: any) => `${error.code} ${error.field}`),
      ['E_VALIDATION_ERROR ageConfirmed', 'E_VALIDATION_ERROR termsAccepted']
    )
    assert.isNull(await User.findBy('email', 'new@test.local'))

    const created = await api(client, 'post', SIGNUP, {
      json: signupForm('new@test.local', { termsAccepted: true }),
    })
    created.assertStatus(200)
    assert.equal(await code(client, 'get', ME, created.body().data.token), 200)
  })

  test('AC2: the first account is the instance admin and is signed in (OSS-08)', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    const created = await api(client, 'post', SIGNUP, { json: signupForm('first@test.local') })
    assert.equal(created.body().data.status, 'signed_in')

    const user = await User.findByOrFail('email', 'first@test.local')
    assert.equal(user.role, 'instance_admin')
  })

  test('AC3: a registered email gets the same answer as a new one (ACC-14)', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    await openRegistration()
    const fresh = await api(client, 'post', SIGNUP, { json: signupForm('same@test.local') })
    const again = await api(client, 'post', SIGNUP, { json: signupForm('same@test.local') })
    fresh.assertStatus(200)
    assert.deepEqual(fresh.body(), { data: { status: 'verification_required' } })
    assert.equal(again.status(), fresh.status())
    assert.deepEqual(again.body(), fresh.body())
  })

  test('AC4/AC5: an unverified user signs in, is stopped elsewhere, and is free after the link', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    const user = await createUser('unverified@test.local', { emailVerifiedAt: null })
    const login = await api(client, 'post', LOGIN, {
      json: { email: user.email, password: PASSWORD },
    })
    const { token } = login.body().data

    const before = await api(client, 'get', ME, { token })
    assert.isFalse(before.body().data.user.emailVerified)
    assert.equal(await code(client, 'post', RESEND, token), 204)
    for (const [method, path] of [
      ['get', TERMS],
      ['post', ACCEPT],
      ['post', REAUTH],
    ] as const) {
      assert.equal(await code(client, method, path, token), 'EMAIL_NOT_VERIFIED', path)
    }

    const verification = await app.container.make(EmailVerificationService)
    const link = new URL(await verification.issueFreshVerificationLink(user.id))
    await client.get(link.pathname + link.search).redirects(0)

    const after = await api(client, 'get', ME, { token })
    assert.isTrue(after.body().data.user.emailVerified)
    assert.equal(await code(client, 'get', TERMS, token), 200)
    assert.equal(await code(client, 'post', LOGOUT, token), 204)
  })

  test('AC6: 2FA needs a second step, once per code and for 5 minutes (IAM-07, IAM-08)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('two-factor@test.local')
    const actor = { userId: user.id, via: 'dashboard' as const }
    const twoFactor = await app.container.make(TwoFactorService)
    const setup = await twoFactor.beginSetup(actor, Date.now())
    const { recoveryCodes } = await twoFactor.confirmSetup(
      actor,
      TOTP.generate({ secret: setup.manualSecret }),
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 60_000
    )
    const totps = await app.container.make(TotpRepository)
    const row = await totps.findByUserId(user.id)
    const totp = TOTP.generate({
      secret: setup.manualSecret,
      timestamp: (Number(row!.lastUsedStep) + 1) * 30_000,
    })

    const challenge = async () => {
      const login = await api(client, 'post', LOGIN, {
        json: { email: user.email, password: PASSWORD },
      })
      login.assertStatus(200)
      assert.deepEqual(Object.keys(login.body().data).toSorted(), ['challenge', 'status'])
      return login.body().data.challenge as string
    }
    const finish = async (pending: string, typed: string) => {
      // The limit has a test of its own.
      await limiter.clear()
      const response = await api(client, 'post', LOGIN_2FA, {
        json: { challenge: pending, code: typed },
      })
      return response.status() === 200 ? response.body().data : response.body().errors[0].code
    }

    const first = await challenge()
    assert.equal(await finish(first, 'WRONG-CODE'), 'INVALID_TWO_FACTOR_CODE')
    const signedIn = await finish(first, totp)
    assert.equal(await code(client, 'get', ME, signedIn.token), 200)
    assert.equal(await finish(first, recoveryCodes[0]), 'TWO_FACTOR_CHALLENGE_EXPIRED')

    const second = await challenge()
    assert.equal(await finish(second, totp), 'INVALID_TWO_FACTOR_CODE')
    const recovered = await finish(second, recoveryCodes[0])
    assert.equal(recovered.status, 'signed_in')

    const third = await challenge()
    assert.equal(await finish(third, recoveryCodes[0]), 'INVALID_TWO_FACTOR_CODE')
    const key = `api_state:two_factor_challenge:${third}`
    assert.closeTo(await redis.ttl(key), 300, 5)
    await redis.del(key)
    assert.equal(await finish(third, recoveryCodes[1]), 'TWO_FACTOR_CHALLENGE_EXPIRED')
  })

  test('AC7: the site and the API share one limit (IAM-21, API-15)', async ({ assert, client }) => {
    const user = await createUser('limited@test.local')
    const wrong = { email: user.email, password: 'wrong-password' }
    for (let attempt = 0; attempt < 3; attempt++) {
      await client.post('/login').form(wrong).withCsrfToken().redirects(0)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const refused = await api(client, 'post', LOGIN, { json: wrong })
      refused.assertStatus(400)
      assert.equal(refused.body().errors[0].code, 'E_INVALID_CREDENTIALS')
    }
    const blocked = await api(client, 'post', LOGIN, { json: wrong })
    blocked.assertStatus(429)
    assert.equal(blocked.body().errors[0].code, 'E_TOO_MANY_REQUESTS')
    assert.isAbove(Number(blocked.header('retry-after')), 0)

    // 2FA counts by the user behind the challenge, so a new challenge
    // does not give new attempts, and the site's attempts count too.
    const twoFactor = await app.container.make(ApiSignInService)
    const actor = { userId: user.id, via: 'dashboard' as const }
    const service = await app.container.make(TwoFactorService)
    const setup = await service.beginSetup(actor, Date.now())
    await service.confirmSetup(
      actor,
      TOTP.generate({ secret: setup.manualSecret }),
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 60_000
    )
    const meta = { userAgent: null, ip: null }
    for (let attempt = 0; attempt < 3; attempt++) {
      await client
        .post('/login/2fa')
        .withSession({ pending2faUserId: user.id, pending2faExpiresAt: Date.now() + 60_000 })
        .form({ code: 'WRONG-CODE' })
        .withCsrfToken()
        .redirects(0)
    }
    const statuses: number[] = []
    for (let attempt = 0; attempt < 3; attempt++) {
      const pending = await twoFactor.signIn(user.email, PASSWORD, meta)
      const response = await api(client, 'post', LOGIN_2FA, {
        json: {
          challenge: pending.status === 'two_factor_required' ? pending.challenge : '',
          code: 'WRONG-CODE',
        },
      })
      statuses.push(response.status())
    }
    assert.deepEqual(statuses, [400, 400, 429])
  })

  test('AC8: forgot-password never tells who has an account, and a reset ends the token (ACC-07)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const path = '/api/v1/auth/forgot-password'
    const user = await createUser('forgot@test.local')
    const { token } = await apiSignIn(user)

    const noMail = await api(client, 'post', path, { json: { email: user.email } })
    noMail.assertStatus(404)
    assert.equal(noMail.body().errors[0].code, 'MAIL_NOT_CONFIGURED')

    cleanup(await configureMail())
    for (const email of [user.email, 'nobody@test.local']) {
      const response = await api(client, 'post', path, { json: { email } })
      response.assertStatus(204)
    }

    const resets = await app.container.make(PasswordResetService)
    const link = new URL(await resets.issueFreshResetLink(user.id))
    const reset = await client
      .post('/reset-password')
      .form({
        token: link.pathname.split('/').at(-1),
        password: 'another-password',
        passwordConfirmation: 'another-password',
      })
      .withCsrfToken()
      .redirects(0)
    reset.assertHeader('location', '/login')
    assert.equal(await code(client, 'get', ME, token), 'E_UNAUTHORIZED_ACCESS')
  })

  test('AC9: a closed, new-terms or mandatory-2FA account gets its code and can leave it', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    const actor = await openRegistration()
    await requireTerms(actor)
    const security = await app.container.make(SecuritySettingsService)
    await security.save(actor, { requireTwoFactorForAll: true })

    // The worst case: closed, unverified, without 2FA and with new terms.
    const user = await createUser('states@test.local', { emailVerifiedAt: null, locale: 'ar' })
    const lifecycle = await app.container.make(AccountLifecycleService)
    await lifecycle.closeAccount({ userId: user.id, via: 'dashboard' })
    const { token } = await apiSignIn(user)

    assert.equal(await code(client, 'get', ME, token), 200)
    assert.equal(await code(client, 'post', RESEND, token), 'ACCOUNT_CLOSED')
    const me = await api(client, 'get', '/api/v1/me', { token })
    assert.isNotNull(me.body().data.closure)
    assert.equal(await code(client, 'get', TERMS, token), 'ACCOUNT_CLOSED')
    assert.equal(await code(client, 'post', REOPEN, token), 204)
    assert.equal(await code(client, 'post', REOPEN, token), 'ACCOUNT_NOT_CLOSED')

    assert.equal(await code(client, 'get', TERMS, token), 'EMAIL_NOT_VERIFIED')
    assert.equal(await code(client, 'post', RESEND, token), 204)
    await db.from('users').where('id', user.id).update({ email_verified_at: new Date() })

    // K102's 2FA setup needs a confirmed identity first.
    const confirmed = await api(client, 'post', REAUTH, { token, json: { password: PASSWORD } })
    confirmed.assertStatus(204)

    const terms = await api(client, 'get', TERMS, { token })
    assert.deepEqual(terms.body().data, {
      required: true,
      termsVersion: '2',
      termsUrl: 'https://example.test/terms',
      privacyUrl: 'https://example.test/privacy',
      changeSummary: 'ملخص',
    })
    assert.equal(await code(client, 'post', ACCEPT, token), 204)
    const accepted = await api(client, 'get', TERMS, { token })
    assert.isFalse(accepted.body().data.required)
  })

  test('AC10: signing one device out leaves the other signed in', async ({ assert, client }) => {
    const user = await createUser('devices@test.local')
    const tokens: string[] = []
    for (const os of ['linux', 'android']) {
      const login = await api(client, 'post', LOGIN, {
        json: { email: user.email, password: PASSWORD },
        headers: { 'X-Agento-Client': `app/1.0.0; os=${os}` },
      })
      tokens.push(login.body().data.token)
    }
    assert.equal(await code(client, 'post', LOGOUT, tokens[0]), 204)
    assert.equal(await code(client, 'get', ME, tokens[0]), 'E_UNAUTHORIZED_ACCESS')
    assert.equal(await code(client, 'get', ME, tokens[1]), 200)
  })

  test('AC11: signing in or the password opens 15 minutes for this device only (IAM-14)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('reauth@test.local')
    const signIn = await app.container.make(ApiSignInService)
    const reauth = await app.container.make(ReauthService)
    const { token, deviceId } = await apiSignIn(user)
    const other = await apiSignIn(user)
    const isFresh = async (id: string) => reauth.isFresh(await signIn.reauthenticatedAt(id))
    assert.isFalse(await isFresh(deviceId))

    const wrong = await api(client, 'post', REAUTH, { token, json: { password: 'wrong' } })
    wrong.assertStatus(400)
    assert.isFalse(await isFresh(deviceId))

    const right = await api(client, 'post', REAUTH, { token, json: { password: PASSWORD } })
    right.assertStatus(204)
    assert.isTrue(await isFresh(deviceId))
    assert.isFalse(await isFresh(other.deviceId))
    assert.closeTo(await redis.ttl(`api_state:reauthenticated_at:${deviceId}`), 900, 5)

    const login = await signIn.signIn(user.email, PASSWORD, { userAgent: null, ip: null })
    assert.equal(login.status, 'signed_in')
    const devices = await db.from('user_devices').where('user_id', user.id).select('id')
    const known = new Set([deviceId, other.deviceId])
    assert.isTrue(await isFresh(devices.find(({ id }) => !known.has(id)).id))
  })
})
