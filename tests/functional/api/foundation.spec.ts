import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { errors as limiterErrors } from '@adonisjs/limiter'
import { errors as vineErrors } from '@vinejs/vine'
import { API_PREFIX } from '#config/api'
import { ApiStateStore } from '#contracts/api_state_store'
import AccountStateException from '#exceptions/account/account_state_exception'
import { describeApiError } from '#exceptions/api_error'
import ApiAccountStateMiddleware from '#middleware/api/api_account_state_middleware'
import User from '#models/user'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AccountOverviewService from '#services/account/account_overview_service'
import ApiTokenService from '#services/account/api_token_service'
import DeviceService from '#services/account/device_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import { api, apiSignIn, contract, contractRoutes } from '#tests/helpers/api'

const ME = '/api/v1/me'

function createUser(email: string, extra: Partial<User> = {}): Promise<User> {
  return User.create({
    fullName: 'App User',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    ...extra,
  })
}

/** Moves the device's last use, past the 60-second cache of live devices. */
async function setLastSeen(deviceId: string, daysAgo: number): Promise<void> {
  await db
    .from('user_devices')
    .where('id', deviceId)
    .update({ last_seen_at: DateTime.now().minus({ days: daysAgo }).toJSDate() })
  await redis.del(`device:active:${deviceId}`, `device:seen:${deviceId}`)
}

test.group('API foundation (K094, T109)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: GET /me needs a valid token', async ({ assert, client }) => {
    const user = await createUser('api-me@test.local')
    const { token } = await apiSignIn(user)

    const ok = await api(client, 'get', ME, { token })
    ok.assertStatus(200)
    assert.equal(ok.body().data.user.id, user.id)
    assert.isUndefined(ok.header('set-cookie'))

    const stored = await db.from('auth_access_tokens').where('tokenable_id', user.id).first()
    assert.notInclude(JSON.stringify(stored), token.split('.')[1])

    const otherId = `oat_${Buffer.from('not-a-uuid').toString('base64url')}.${token.split('.')[1]}`
    for (const bad of [undefined, 'garbage', `${token}x`, otherId]) {
      const response = await api(client, 'get', ME, { token: bad })
      response.assertStatus(401)
      assert.equal(response.body().errors[0].code, 'E_UNAUTHORIZED_ACCESS')
    }

    await db.from('auth_access_tokens').where('tokenable_id', user.id).delete()
    const deleted = await api(client, 'get', ME, { token })
    deleted.assertStatus(401)
  })

  test('AC2: the session does not open the API, and a token does not open the site', async ({
    client,
  }) => {
    const user = await createUser('api-separate@test.local')
    const { token, deviceId } = await apiSignIn(user)

    const withSession = await client.get(ME).withSession({ auth_web: user.id, deviceId })
    withSession.assertStatus(401)

    const site = await client
      .get('/settings/account')
      .header('Authorization', `Bearer ${token}`)
      .redirects(0)
    site.assertStatus(302)
    site.assertHeader('location', '/login')
  })

  test('AC3: signing the device out, a password change and closing the account end the token', async ({
    assert,
    client,
  }) => {
    const devices = await app.container.make(DeviceService)
    const lifecycle = await app.container.make(AccountLifecycleService)
    const tokens = await app.container.make(ApiTokenService)
    const user = await createUser('api-revoke@test.local')
    const actor = { userId: user.id, via: 'dashboard' as const }

    const ways: Record<string, (deviceId: string) => Promise<unknown>> = {
      'devices page': (deviceId) => devices.revokeDevice(actor, deviceId, null),
      // What a password change and a reset call (ACC-07).
      'password change': () => devices.revokeOtherDevices(actor, null),
      'sign-out': (deviceId) => tokens.revokeCurrent({ userId: user.id, via: 'app' }, deviceId),
      'closing': () => lifecycle.closeAccount(actor),
    }
    for (const [way, end] of Object.entries(ways)) {
      const { token, deviceId } = await apiSignIn(user)
      const before = await api(client, 'get', ME, { token })
      assert.equal(before.status(), 200, way)
      await end(deviceId)
      const after = await api(client, 'get', ME, { token })
      assert.equal(after.status(), 401, way)
    }

    await tokens.deleteOrphanedTokens()
    assert.isNull(await db.from('auth_access_tokens').where('tokenable_id', user.id).first())
  })

  test('AC4: a device unused for 90 days is signed out, and use renews it (ACC-16)', async ({
    client,
  }) => {
    const user = await createUser('api-idle@test.local')
    const { token, deviceId } = await apiSignIn(user)

    // Day 89, then 89 more days after that use: the first one renewed it.
    for (let round = 0; round < 2; round++) {
      await setLastSeen(deviceId, 89)
      const used = await api(client, 'get', ME, { token })
      used.assertStatus(200)
      const row = await db.from('user_devices').where('id', deviceId).first()
      if (Date.now() - row.last_seen_at.getTime() > 60_000) {
        throw new Error('the use did not renew the device')
      }
    }

    await setLastSeen(deviceId, 91)
    const idle = await api(client, 'get', ME, { token })
    idle.assertStatus(401)
  })

  test('AC5: the devices list shows the app and its system (ACC-15)', async ({ assert }) => {
    const user = await createUser('api-label@test.local')
    await apiSignIn(user, 'app/1.2.0; os=windows')
    await apiSignIn(user, '<b>app</b>; os=windows')

    const devices = await app.container.make(DeviceService)
    const active = await devices.listActiveForUser(user.id)
    const labels = active.map((device) => device.deviceLabel)
    assert.sameMembers(labels, ['Agento App · Windows', 'Unknown device'])
  })

  test('AC6: an account that must finish a step gets its code (API-04)', async ({
    assert,
    cleanup,
  }) => {
    const mail = await app.container.make(MailSettingsService)
    cleanup(
      mail.setEnvReaderForTesting(() => ({
        transport: 'resend',
        fromName: 'Agento',
        fromAddress: 'no-reply@agento.test',
        secret: 're_test_key',
      }))
    )
    mail.clearCache()
    cleanup(() => mail.clearCache())
    const admin = await createUser('api-admin@test.local', { role: 'instance_admin' })
    const legal = await app.container.make(LegalSettingsService)
    const security = await app.container.make(SecuritySettingsService)

    const middleware = await app.container.make(ApiAccountStateMiddleware)
    const run = async (user: User, allow: any[] = []) => {
      const ctx = await testUtils.createHttpContext()
      ctx.auth = { getUserOrFail: () => user } as any
      try {
        await middleware.handle(ctx, async () => {}, { allow })
        return 'passed'
      } catch (error: any) {
        return `${error.status} ${error.code}`
      }
    }

    const closed = await createUser('api-closed@test.local', { status: 'closed' })
    assert.equal(await run(closed), '403 ACCOUNT_CLOSED')
    assert.equal(await run(closed, ['ACCOUNT_CLOSED']), 'passed')

    const unverified = await createUser('api-unverified@test.local', { emailVerifiedAt: null })
    assert.equal(await run(unverified), '403 EMAIL_NOT_VERIFIED')
    assert.equal(await run(unverified, ['EMAIL_NOT_VERIFIED']), 'passed')

    const user = await createUser('api-steps@test.local')
    await security.save({ userId: admin.id, via: 'admin' }, { requireTwoFactorForAll: true })
    assert.equal(await run(user), '403 TWO_FACTOR_MANDATORY')
    await legal.saveSettings(
      { userId: admin.id, via: 'admin' },
      {
        minimumAge: 18,
        requireTerms: true,
        termsVersion: '2',
        termsUrl: 'https://example.test/terms',
        privacyUrl: 'https://example.test/privacy',
        changeSummary: null,
      }
    )
    assert.equal(await run(user, ['TWO_FACTOR_MANDATORY']), '403 TERMS_ACCEPTANCE_REQUIRED')
    assert.equal(await run(user, ['TWO_FACTOR_MANDATORY', 'TERMS_ACCEPTANCE_REQUIRED']), 'passed')
  })

  test('AC7: every failure is JSON in the user language', async ({ assert, client, swap }) => {
    const user = await createUser('api-errors@test.local', { locale: 'ar' })
    const { token } = await apiSignIn(user)

    for (const [method, path] of [
      ['get', '/api/v1/nope'],
      ['post', ME],
    ] as const) {
      const en = await client[method](path).header('Accept', 'text/html').redirects(0)
      en.assertStatus(404)
      assert.equal(en.body().errors[0].message, 'This was not found.')
      const ar = await client[method](path).header('Accept-Language', 'ar').redirects(0)
      assert.equal(ar.body().errors[0].message, 'العنصر المطلوب غير موجود.')
    }

    swap(AccountOverviewService, {
      forUser: async () => {
        throw new Error('select secret_column from users')
      },
    } as any)
    const crash = await api(client, 'get', ME, { token })
    crash.assertStatus(500)
    const [error] = crash.body().errors
    assert.equal(error.code, 'INTERNAL_ERROR')
    assert.equal(error.message, 'حدث خطأ غير متوقع من جهتنا.')
    assert.isNotEmpty(error.requestId)
    assert.notInclude(crash.text(), 'secret_column')

    // No route validates input or has a rate limit yet, so these two go
    // through the handler's function.
    const ctx = await testUtils.createHttpContext()
    ctx.i18n = i18nManager.locale('ar')
    const invalid = describeApiError(
      new vineErrors.E_VALIDATION_ERROR([{ field: 'email', message: 'مطلوب', rule: 'required' }]),
      ctx
    )
    assert.deepEqual(invalid, {
      status: 422,
      body: {
        errors: [
          { code: 'E_VALIDATION_ERROR', message: 'مطلوب', field: 'email', reason: 'required' },
        ],
      },
    })
    const limited = describeApiError(
      new limiterErrors.E_TOO_MANY_REQUESTS({ limit: 5, remaining: 0, availableIn: 9 } as any),
      ctx
    )
    assert.equal(limited.status, 429)
    assert.equal(limited.body.errors[0].code, 'E_TOO_MANY_REQUESTS')
    assert.match(limited.body.errors[0].message, /محاولات كثيرة/)
    const state = describeApiError(new AccountStateException('TWO_FACTOR_MANDATORY'), ctx)
    assert.equal(state.body.errors[0].message, 'التحقق الثنائي مطلوب لحسابك. فعّله للمتابعة.')
  })

  test('AC8: only the app origins pass CORS, on the API only (API-40)', async ({
    assert,
    client,
  }) => {
    const allowed = async (path: string, origin: string, method: string) => {
      const response = await client
        .options(path)
        .header('Origin', origin)
        .header('Access-Control-Request-Method', method)
        .header('Access-Control-Request-Headers', 'authorization')
      assert.isUndefined(response.header('access-control-allow-credentials'))
      return response.header('access-control-allow-origin')
    }

    for (const method of ['PATCH', 'DELETE']) {
      assert.equal(await allowed(ME, 'tauri://localhost', method), 'tauri://localhost')
      assert.equal(await allowed(ME, 'http://tauri.localhost', method), 'http://tauri.localhost')
      assert.isUndefined(await allowed(ME, 'https://evil.example', method))
      assert.isUndefined(await allowed('/login', 'tauri://localhost', method))
    }
  })

  test('AC9: the contract and the routes list each other exactly (API-06)', async ({ assert }) => {
    const routes = Object.values(router.toJSON())
      .flat()
      .filter((route) => route.pattern.startsWith(`${API_PREFIX}/`))
      .flatMap((route) =>
        route.methods
          .filter((method) => method !== 'HEAD')
          .map((method) => {
            const path = route.pattern.slice(API_PREFIX.length).replaceAll(/:(\w+)/g, '{$1}')
            return `${method} ${path}`
          })
      )
    assert.sameMembers(contractRoutes(), routes)

    const withoutMe = { ...contract.paths }
    delete withoutMe['/me']
    assert.notSameMembers(contractRoutes({ paths: withoutMe }), routes)
    assert.notSameMembers(
      contractRoutes({ paths: { ...contract.paths, '/ghost': { get: {} } } }),
      routes
    )
  })

  test('GET /instance is public', async ({ assert, client }) => {
    const response = await api(client, 'get', '/api/v1/instance')
    response.assertStatus(200)
    assert.equal(response.body().data.apiVersion, 'v1')
  })

  test('ApiStateStore: a value is taken once and expires (API-14)', async ({ assert }) => {
    const store = await app.container.make(ApiStateStore)
    const key = crypto.randomUUID()
    await store.put('test', key, { userId: 'u1' }, 60)
    assert.deepEqual(await store.get('test', key), { userId: 'u1' })
    const taken = await Promise.all([store.take('test', key), store.take('test', key)])
    assert.sameDeepMembers(taken, [{ userId: 'u1' }, null])

    await store.put('test', key, 1, 1)
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    assert.isNull(await store.get('test', key))
  })
})
