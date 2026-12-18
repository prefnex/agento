import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import { Bouncer } from '@adonisjs/bouncer'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import type { HttpContext } from '@adonisjs/core/http'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import * as namedLimiters from '#start/limiter'
import AdminPolicy from '#policies/admin_policy'
import AccountPolicy from '#policies/account_policy'
import TwoFactorService from '#services/account/two_factor_service'
import { TOTP } from 'otpauth'

const TOO_MANY_MESSAGE = 'Too many attempts. Please wait a moment and try again.'

/**
 * K020 (ACC-08): instance admins must complete 2FA setup before the
 * dashboard funnel lets them through, so the active-admin fixture does.
 */
async function enableTwoFactor(user: User): Promise<void> {
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

type LimiterMiddleware = typeof namedLimiters.twoFactorLimiter

/**
 * Minimal HttpContext stand-in for invoking named limiter middleware
 * directly (K016-R1). Only the surface the builders and the limiter's
 * define() wrapper touch is implemented; response headers are recorded.
 */
function mockLimiterContext(options: {
  email?: string
  pending2faUserId?: string
  userId?: string
  ip?: string
}): { ctx: HttpContext; headers: Map<string, unknown> } {
  const headers = new Map<string, unknown>()
  const ip = options.ip ?? '127.0.0.1'
  const ctx = {
    request: {
      ip: () => ip,
      input: (key: string) => (key === 'email' ? options.email : undefined),
    },
    session: {
      get: (key: string) => (key === 'pending2faUserId' ? options.pending2faUserId : undefined),
    },
    auth: {
      user: options.userId ? { id: options.userId } : undefined,
    },
    response: {
      header: (name: string, value: unknown) => {
        headers.set(name, value)
      },
    },
  }

  return { ctx: ctx as unknown as HttpContext, headers }
}

async function invokeLimiter(middleware: LimiterMiddleware, ctx: HttpContext): Promise<void> {
  await middleware(ctx, async () => undefined)
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Authorization and rate limiting (K016)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC4: start/limiter.ts exports every named limiter and Redis is the default store', async ({
    assert,
  }) => {
    assert.equal(typeof namedLimiters.authLoginLimiter, 'function')
    assert.equal(typeof namedLimiters.twoFactorLimiter, 'function')
    assert.equal(typeof namedLimiters.authSignupLimiter, 'function')
    assert.equal(typeof namedLimiters.passwordResetLimiter, 'function')
    assert.equal(typeof namedLimiters.emailVerificationResendLimiter, 'function')
    assert.equal(typeof namedLimiters.channelLinkCodeLimiter, 'function')
    assert.equal(typeof namedLimiters.webhookLimiter, 'function')
    assert.equal(typeof namedLimiters.assistantMessageLimiter, 'function')
    assert.equal(limiter.config.default, 'redis')
  })

  test('AC4: IAM-21 thresholds for twoFactor, passwordReset and emailVerificationResend limiters', async ({
    assert,
    cleanup,
  }) => {
    cleanup(async () => {
      await limiter.clear()
    })

    async function exercise(
      middleware: LimiterMiddleware,
      makeMock: () => { ctx: HttpContext; headers: Map<string, unknown> },
      options: { requests: number; duration: string },
      fullKey: string,
      minAvailableIn: number,
      maxAvailableIn: number
    ) {
      const mock = makeMock()

      for (let attempt = 1; attempt <= 5; attempt++) {
        await invokeLimiter(middleware, mock.ctx)
        assert.equal(mock.headers.get('X-RateLimit-Limit'), 5)
        assert.equal(mock.headers.get('X-RateLimit-Remaining'), 5 - attempt)
      }

      let failure: unknown
      try {
        await invokeLimiter(middleware, mock.ctx)
      } catch (error) {
        failure = error
      }
      assert.equal((failure as { code?: string }).code, 'E_TOO_MANY_REQUESTS')
      assert.equal((failure as { status?: number }).status, 429)

      // The counter really lives in Redis under the expected key/window.
      const redisLimiter = limiter.use('redis', options)
      const state = await redisLimiter.get(fullKey)
      assert.exists(state)
      assert.isAtLeast(state!.consumed, 5)
      assert.equal(state!.limit, 5)
      assert.isAtLeast(state!.availableIn, minAvailableIn)
      assert.isAtMost(state!.availableIn, maxAvailableIn)
    }

    await exercise(
      namedLimiters.twoFactorLimiter,
      () => mockLimiterContext({ pending2faUserId: 'pending-user-1' }),
      { requests: 5, duration: '15 minutes' },
      'two_factor_2fa:127.0.0.1:pending-user-1',
      800,
      900
    )

    await exercise(
      namedLimiters.passwordResetLimiter,
      () => mockLimiterContext({ email: '  Reset-User@Test.Local  ' }),
      { requests: 5, duration: '1 hour' },
      'password_reset_reset:127.0.0.1:reset-user@test.local',
      3500,
      3600
    )

    await exercise(
      namedLimiters.emailVerificationResendLimiter,
      () => mockLimiterContext({ userId: 'user-42' }),
      { requests: 5, duration: '1 hour' },
      'email_verification_resend_verify_resend:127.0.0.1:user-42',
      3500,
      3600
    )
  })

  test('AC1: AdminPolicy and AccountPolicy authorize capabilities without Lucid models', async ({
    assert,
  }) => {
    const adminPolicy = new AdminPolicy()
    const accountPolicy = new AccountPolicy()

    const activeAdmin = {
      id: 'admin-1',
      role: 'instance_admin',
      status: 'active',
      emailVerifiedAt: null,
    }
    const suspendedAdmin = { ...activeAdmin, id: 'admin-2', status: 'suspended' }
    const regularUser = { id: 'user-1', role: 'user', status: 'active', emailVerifiedAt: null }
    const suspendedUser = { ...regularUser, id: 'user-2', status: 'suspended' }

    assert.isTrue(adminPolicy.manageInstance(activeAdmin))
    assert.isFalse(adminPolicy.manageInstance(suspendedAdmin))
    assert.isFalse(adminPolicy.manageInstance(regularUser))
    assert.isTrue(accountPolicy.manageOwnAccount(regularUser))
    assert.isTrue(accountPolicy.manageOwnAccount(activeAdmin))
    assert.isFalse(accountPolicy.manageOwnAccount(suspendedUser))

    const adminBouncer = new Bouncer(activeAdmin)
    assert.isTrue(await adminBouncer.with(AdminPolicy).allows('manageInstance'))
    assert.isFalse(await new Bouncer(regularUser).with(AdminPolicy).allows('manageInstance'))
    assert.isFalse(await new Bouncer(suspendedAdmin).with(AdminPolicy).allows('manageInstance'))
    assert.isTrue(await new Bouncer(regularUser).with(AccountPolicy).allows('manageOwnAccount'))
    assert.isFalse(await new Bouncer(suspendedUser).with(AccountPolicy).allows('manageOwnAccount'))

    let failure: unknown
    try {
      await new Bouncer(regularUser).with(AdminPolicy).authorize('manageInstance')
    } catch (error) {
      failure = error
    }
    assert.equal((failure as { code?: string }).code, 'E_AUTHORIZATION_FAILURE')
    assert.equal((failure as { status?: number }).status, 403)

    // IAM-11: policies must not pull in Lucid models (ARC-33).
    for (const file of ['admin_policy.ts', 'account_policy.ts']) {
      const source = await readFile(app.makePath(`app/policies/${file}`), 'utf8')
      assert.isFalse(source.includes('#models'), `${file} imports a Lucid model`)
      assert.isFalse(source.includes('@adonisjs/lucid'), `${file} imports Lucid`)
    }
  })

  test('AC2: regular user gets the localized 403 page, active admin gets 200, suspended admin gets 403', async ({
    assert,
    client,
  }) => {
    const regularUser = await User.create({
      fullName: 'Regular User',
      email: 'regular-admin@test.local',
      password: 'secret-password',
      role: 'user',
    })
    const adminUser = await User.create({
      fullName: 'Instance Admin',
      email: 'active-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      status: 'active',
    })
    await enableTwoFactor(adminUser)
    const suspendedAdmin = await User.create({
      fullName: 'Suspended Admin',
      email: 'suspended-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      status: 'suspended',
    })

    const denied = await client
      .get('/admin')
      .withSession(await authSessionFor(regularUser))
      .withInertia()
    denied.assertStatus(403)
    denied.assertInertiaComponent('errors/forbidden')
    assert.equal(denied.inertiaProps.pageMessages['errors.pages.forbidden.title'], 'Access denied')
    assert.equal(
      denied.inertiaProps.pageMessages['errors.pages.forbidden.message'],
      'You do not have permission to view this page.'
    )

    // K017: /admin redirects to the instance settings screen.
    const redirect = await client
      .get('/admin')
      .withSession(await authSessionFor(adminUser))
      .redirects(0)
    redirect.assertStatus(302)
    redirect.assertHeader('location', '/admin/instance')

    const allowed = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(adminUser))
      .withInertia()
    allowed.assertStatus(200)
    allowed.assertInertiaComponent('admin/instance')

    const suspendedDenied = await client
      .get('/admin')
      .withSession(await authSessionFor(suspendedAdmin))
      .withInertia()
    suspendedDenied.assertStatus(403)
    suspendedDenied.assertInertiaComponent('errors/forbidden')

    const guest = await client.get('/admin').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')
  })

  test('AC2: the 403 page is localized in Arabic for Arabic-locale users', async ({
    assert,
    client,
  }) => {
    const arabicUser = await User.create({
      fullName: 'Arabic User',
      email: 'arabic-admin@test.local',
      password: 'secret-password',
      role: 'user',
      locale: 'ar',
    })

    const denied = await client
      .get('/admin')
      .withSession(await authSessionFor(arabicUser))
      .withInertia()
    denied.assertStatus(403)
    denied.assertInertiaComponent('errors/forbidden')
    assert.equal(
      denied.inertiaProps.pageMessages['errors.pages.forbidden.title'],
      'غير مسموح بالوصول'
    )
    assert.equal(
      denied.inertiaProps.pageMessages['errors.pages.forbidden.message'],
      'لا تملك صلاحية عرض هذه الصفحة.'
    )
    assert.equal(
      denied.inertiaProps.pageMessages['errors.pages.forbidden.back'],
      'العودة إلى الرئيسية'
    )
  })

  test('AC2: API callers receive a 403 JSON error instead of the HTML page', async ({
    assert,
    client,
  }) => {
    const regularUser = await User.create({
      fullName: 'Regular User',
      email: 'regular-admin-json@test.local',
      password: 'secret-password',
      role: 'user',
    })

    const response = await client
      .get('/admin')
      .withSession(await authSessionFor(regularUser))
      .header('Accept', 'application/json')

    response.assertStatus(403)
    assert.deepEqual(response.body(), {
      errors: [{ message: 'You are not allowed to access this page.' }],
    })
  })

  test('AC3: the 6th failed login within 15 minutes is blocked (Redis store)', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(async () => {
      await limiter.clear()
    })

    await User.create({
      fullName: 'Rate Limited User',
      email: 'rl-login@test.local',
      password: 'secret-password',
    })

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await client
        .post('/login')
        .form({ email: 'rl-login@test.local', password: 'wrong-password' })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      assert.notEqual(response.flashMessage('error'), TOO_MANY_MESSAGE)
    }

    const blocked = await client
      .post('/login')
      .form({ email: 'rl-login@test.local', password: 'wrong-password' })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)

    const apiBlocked = await client
      .post('/login')
      .header('Accept', 'application/json')
      .form({ email: 'rl-login@test.local', password: 'wrong-password' })
      .withCsrfToken()
      .redirects(0)
    apiBlocked.assertStatus(429)
    assert.deepEqual(apiBlocked.body(), { errors: [{ message: TOO_MANY_MESSAGE }] })

    // The HTTP limiter really consumed from the Redis store: the same
    // counter is visible through limiter.use('redis', ...).
    const redisLimiter = limiter.use('redis', { requests: 5, duration: '15 minutes' })
    const state = await redisLimiter.get('auth_login_login:127.0.0.1:rl-login@test.local')
    assert.exists(state)
    assert.isAtLeast(state!.consumed, 5)
    assert.equal(state!.limit, 5)

    // Direct consumption against a fresh key blocks after 5 attempts.
    const probeKey = 'k016-probe:127.0.0.1'
    for (let attempt = 1; attempt <= 5; attempt++) {
      await redisLimiter.consume(probeKey)
    }
    let failure: unknown
    try {
      await redisLimiter.consume(probeKey)
    } catch (error) {
      failure = error
    }
    assert.equal((failure as { code?: string }).code, 'E_TOO_MANY_REQUESTS')
  })

  test('AC3: the 6th signup within 1 hour is blocked', async ({ assert, client, cleanup }) => {
    cleanup(async () => {
      await limiter.clear()
    })

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await client
        .post('/signup')
        .form({
          fullName: `Rate Limited ${attempt}`,
          email: `rl-signup-${attempt}@test.local`,
          password: 'secret-password',
          passwordConfirmation: 'secret-password',
          ageConfirmed: true,
        })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      assert.notEqual(response.flashMessage('error'), TOO_MANY_MESSAGE)
    }

    const blocked = await client
      .post('/signup')
      .form({
        fullName: 'Rate Limited 6',
        email: 'rl-signup-6@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)
  })
})
