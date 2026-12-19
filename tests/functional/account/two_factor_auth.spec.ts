import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import encryption from '@adonisjs/core/services/encryption'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import TotpRepository from '#repositories/account/totp_repository'
import MailSettingsService from '#services/settings/mail_settings_service'

const PASSWORD = 'secret-password'
const INVALID_CODE_MESSAGE = 'That code is invalid. Check the code and try again.'
const TOO_MANY_MESSAGE = 'Too many attempts. Please wait a moment and try again.'
const REAUTH_REQUIRED_MESSAGE = 'Please confirm your password to continue.'
const MANDATORY_MESSAGE =
  'Two-factor authentication is required for your account and cannot be turned off.'
const ENABLED_MESSAGE = 'Two-factor authentication is now on.'

function actorFor(userId: string) {
  return { userId, via: 'dashboard' as const }
}

function wrongCodeFor(secret: string): string {
  const code = TOTP.generate({ secret })
  return code === '000000' ? '111111' : '000000'
}

async function enableTwoFactor(
  service: TwoFactorService,
  user: User
): Promise<{ manualSecret: string; recoveryCodes: string[] }> {
  const setup = await service.beginSetup(actorFor(user.id), Date.now())
  const code = TOTP.generate({ secret: setup.manualSecret })
  const confirmed = await service.confirmSetup(
    actorFor(user.id),
    code,
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
  return { manualSecret: setup.manualSecret, recoveryCodes: confirmed.recoveryCodes }
}
/** Next usable login code: setup consumed its own step (K020-Q1). */
async function nextStepCode(userId: string, secret: string): Promise<string> {
  const totps = await app.container.make(TotpRepository)
  const row = await totps.findByUserId(userId)
  if (!row || row.lastUsedStep === null) {
    throw new Error('Expected 2FA setup to have recorded the confirmation step')
  }
  return TOTP.generate({ secret, timestamp: (Number(row.lastUsedStep) + 1) * 30_000 })
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Two-factor sign-in and mandatory 2FA (K020)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    const mailSettings = await app.container.make(MailSettingsService)
    mailSettings.clearCache()
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC1/AC2: password sign-in opens a 5-minute pending window walled to /login/2fa; the TOTP code completes sign-in once and replay fails', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Pending User',
      email: 'pending-2fa@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const { manualSecret } = await enableTwoFactor(service, user)

    const login = await client
      .post('/login')
      .form({ email: user.email, password: PASSWORD })
      .withCsrfToken()
      .redirects(0)
    login.assertStatus(302)
    login.assertHeader('location', '/login/2fa')
    assert.equal(login.session('pending2faUserId'), user.id)
    const pendingExpiresAt = login.session('pending2faExpiresAt') as number
    assert.isNumber(pendingExpiresAt)
    assert.isAtMost(pendingExpiresAt - Date.now(), 5 * 60_000)
    assert.isUndefined(login.session('auth_web'))

    const pendingSession = {
      pending2faUserId: user.id,
      pending2faExpiresAt: pendingExpiresAt,
    }

    // Inside the window every page except the challenge is walled off.
    const walled = await client.get('/dashboard').withSession(pendingSession).redirects(0)
    walled.assertStatus(302)
    walled.assertHeader('location', '/login/2fa')

    const challenge = await client.get('/login/2fa').withSession(pendingSession).withInertia()
    challenge.assertStatus(200)
    challenge.assertInertiaComponent('auth/two_factor')

    const wrong = await client
      .post('/login/2fa')
      .withSession(pendingSession)
      .header('referer', '/login/2fa')
      .form({ code: wrongCodeFor(manualSecret) })
      .withCsrfToken()
      .redirects(0)
    wrong.assertStatus(302)
    wrong.assertHeader('location', '/login/2fa')
    wrong.assertFlashMessage('error', INVALID_CODE_MESSAGE)
    assert.isUndefined(wrong.session('auth_web'))

    const code = await nextStepCode(user.id, manualSecret)
    const verified = await client
      .post('/login/2fa')
      .withSession(pendingSession)
      .header('referer', '/login/2fa')
      .form({ code })
      .withCsrfToken()
      .redirects(0)
    verified.assertStatus(302)
    verified.assertHeader('location', '/dashboard')
    verified.assertSession('auth_web', user.id)
    assert.isUndefined(verified.session('pending2faUserId'))

    // Replay: a fresh sign-in with the same code in the same step fails.
    const relogin = await client
      .post('/login')
      .form({ email: user.email, password: PASSWORD })
      .withCsrfToken()
      .redirects(0)
    const replaySession = {
      pending2faUserId: relogin.session('pending2faUserId') as string,
      pending2faExpiresAt: relogin.session('pending2faExpiresAt') as number,
    }
    const replay = await client
      .post('/login/2fa')
      .withSession(replaySession)
      .header('referer', '/login/2fa')
      .form({ code })
      .withCsrfToken()
      .redirects(0)
    replay.assertStatus(302)
    replay.assertFlashMessage('error', INVALID_CODE_MESSAGE)
    assert.isUndefined(replay.session('auth_web'))

    // Expiry: past the 5-minute window the pending keys are cleared and
    // the request falls back to the ordinary guest wall (plain /login).
    const expired = await client
      .get('/dashboard')
      .withSession({ pending2faUserId: user.id, pending2faExpiresAt: Date.now() - 1 })
      .redirects(0)
    expired.assertStatus(302)
    expired.assertHeader('location', '/login')
  })

  test('AC3: a recovery code signs in when the authenticator is unavailable and cannot be reused', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Recovery Sign-in User',
      email: 'recovery-signin@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const { recoveryCodes } = await enableTwoFactor(service, user)

    async function pendingAfterLogin() {
      const login = await client
        .post('/login')
        .form({ email: user.email, password: PASSWORD })
        .withCsrfToken()
        .redirects(0)
      login.assertHeader('location', '/login/2fa')
      return {
        pending2faUserId: login.session('pending2faUserId') as string,
        pending2faExpiresAt: login.session('pending2faExpiresAt') as number,
      }
    }

    const first = await client
      .post('/login/2fa')
      .withSession(await pendingAfterLogin())
      .header('referer', '/login/2fa')
      .form({ code: recoveryCodes[0] })
      .withCsrfToken()
      .redirects(0)
    first.assertStatus(302)
    first.assertHeader('location', '/dashboard')
    first.assertSession('auth_web', user.id)

    const second = await client
      .post('/login/2fa')
      .withSession(await pendingAfterLogin())
      .header('referer', '/login/2fa')
      .form({ code: recoveryCodes[0] })
      .withCsrfToken()
      .redirects(0)
    second.assertStatus(302)
    second.assertFlashMessage('error', INVALID_CODE_MESSAGE)
    assert.isUndefined(second.session('auth_web'))
  })

  test('AC4: instance admins are always funnelled to setup, and the instance-wide setting funnels regular users too', async ({
    assert,
    client,
  }) => {
    const securitySettings = await app.container.make(SecuritySettingsService)

    const admin = await User.create({
      fullName: 'Mandatory Admin',
      email: 'mandatory-admin@test.local',
      password: PASSWORD,
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
    })
    const regular = await User.create({
      fullName: 'Mandatory Regular',
      email: 'mandatory-regular@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const funnelled = await client
      .get('/dashboard')
      .withSession(await authSessionFor(admin))
      .redirects(0)
    funnelled.assertStatus(302)
    funnelled.assertHeader('location', '/settings/security')

    const securityPage = await client
      .get('/settings/security')
      .withSession(await authSessionFor(admin))
      .withInertia()
    securityPage.assertStatus(200)
    assert.isFalse(securityPage.inertiaProps.settingsData.security.twoFactorEnabled)
    assert.isTrue(securityPage.inertiaProps.settingsData.security.twoFactorMandatory)

    const service = await app.container.make(TwoFactorService)
    await enableTwoFactor(service, admin)

    const allowed = await client.get('/dashboard').withSession(await authSessionFor(admin))
    allowed.assertStatus(200)

    // The admin turns the instance-wide mandate on (ACC-08).
    const patched = await client
      .patch('/admin/instance/security')
      .withSession(await authSessionFor(admin, { reauthenticatedAt: Date.now() }))
      .header('referer', '/admin/instance')
      .form({ requireTwoFactorForAll: true })
      .withCsrfToken()
      .redirects(0)
    patched.assertStatus(302)
    const settingsAfterPatch = await securitySettings.getSettings()
    assert.isTrue(settingsAfterPatch.requireTwoFactorForAll)

    const regularFunnelled = await client
      .get('/dashboard')
      .withSession(await authSessionFor(regular))
      .redirects(0)
    regularFunnelled.assertStatus(302)
    regularFunnelled.assertHeader('location', '/settings/security')

    // Mandatory really means mandatory: disabling is refused (ACC-08).
    const { recoveryCodes } = await enableTwoFactor(service, regular)
    assert.lengthOf(recoveryCodes, 10)
    const disable = await client
      .delete('/settings/security/2fa')
      .withSession(await authSessionFor(regular, { reauthenticatedAt: Date.now() }))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    disable.assertStatus(302)
    disable.assertFlashMessage('error', MANDATORY_MESSAGE)
    assert.isTrue(await service.isEnabled(regular.id))

    // ACC-08 as amended (2026-12-18): the super admin can turn the admin
    // mandate off; a second admin without 2FA is then funnelled no more.
    const secondAdmin = await User.create({
      fullName: 'Second Admin',
      email: 'mandatory-admin-2@test.local',
      password: PASSWORD,
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
    })
    const secondFunnelled = await client
      .get('/dashboard')
      .withSession(await authSessionFor(secondAdmin))
      .redirects(0)
    secondFunnelled.assertStatus(302)
    secondFunnelled.assertHeader('location', '/settings/security')

    const patchedOff = await client
      .patch('/admin/instance/security')
      .withSession(await authSessionFor(admin, { reauthenticatedAt: Date.now() }))
      .header('referer', '/admin/instance')
      .form({ requireTwoFactorForAll: false, requireTwoFactorForAdmins: false })
      .withCsrfToken()
      .redirects(0)
    patchedOff.assertStatus(302)
    assert.isFalse(await securitySettings.isMandatoryForRole('instance_admin'))

    const allowedSecond = await client
      .get('/dashboard')
      .withSession(await authSessionFor(secondAdmin))
    allowedSecond.assertStatus(200)
  })

  test('AC5: setup requires a fresh re-auth window, then enables 2FA end to end over HTTP', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Setup Flow User',
      email: 'setup-flow@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)

    const staleSetup = await client
      .post('/settings/security/2fa/setup')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    staleSetup.assertStatus(302)
    staleSetup.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    assert.isFalse(await service.isEnabled(user.id))

    const reauthResponse = await client
      .post('/settings/reauth')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .form({ password: PASSWORD })
      .withCsrfToken()
      .redirects(0)
    reauthResponse.assertStatus(302)
    const reauth = reauthResponse.session('reauthenticatedAt') as number
    assert.isNumber(reauth)
    const setup = await client
      .post('/settings/security/2fa/setup')
      .withSession(await authSessionFor(user, { reauthenticatedAt: reauth }))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    setup.assertStatus(302)
    setup.assertHeader('location', '/settings/security')
    const pendingSecret = setup.session('pendingTotpSecret') as string
    assert.isString(pendingSecret)
    const pendingExpiresAt = setup.session('pendingTotpSecretExpiresAt') as number
    assert.isNumber(pendingExpiresAt)

    // The pending secret in the session is the encrypted form only; the
    // plaintext base32 (what the setup dialog shows) decrypts from it.
    const decrypted = encryption.decrypt<string>(pendingSecret, 'user_totp.secret')
    assert.isString(decrypted)
    if (decrypted === null) {
      throw new Error('Expected the pending secret to decrypt to the manual key')
    }
    const manualSecret: string = decrypted

    const confirmed = await client
      .post('/settings/security/2fa/confirm')
      .withSession(
        await authSessionFor(user, {
          reauthenticatedAt: reauth,
          pendingTotpSecret: pendingSecret,
          pendingTotpSecretExpiresAt: pendingExpiresAt,
        })
      )
      .header('referer', '/settings/security')
      .form({ code: TOTP.generate({ secret: manualSecret }) })
      .withCsrfToken()
      .redirects(0)
    confirmed.assertStatus(302)
    confirmed.assertFlashMessage('success', ENABLED_MESSAGE)
    assert.isTrue(await service.isEnabled(user.id))
    const status = await service.getStatus(user.id)
    assert.isTrue(status.enabled)
    assert.equal(status.remainingRecoveryCodes, 10)
  })

  test('IAM-21: twoFactorLimiter blocks the 6th setup-confirmation attempt', async ({ client }) => {
    const user = await User.create({
      fullName: 'Confirm Limited User',
      email: 'confirm-limited-2fa@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const freshAt = Date.now()
    const setup = await service.beginSetup(actorFor(user.id), freshAt)
    const attemptSession = await authSessionFor(user, {
      reauthenticatedAt: freshAt,
      pendingTotpSecret: setup.encryptedPendingSecret,
      pendingTotpSecretExpiresAt: freshAt + 15 * 60_000,
    })

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await client
        .post('/settings/security/2fa/confirm')
        .withSession(attemptSession)
        .header('referer', '/settings/security')
        .form({ code: wrongCodeFor(setup.manualSecret) })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('error', INVALID_CODE_MESSAGE)
    }

    const blocked = await client
      .post('/settings/security/2fa/confirm')
      .withSession(attemptSession)
      .header('referer', '/settings/security')
      .form({ code: wrongCodeFor(setup.manualSecret) })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)
  })

  test('IAM-21: twoFactorLimiter blocks the 6th challenge attempt in the window', async ({
    client,
  }) => {
    const user = await User.create({
      fullName: 'Limited User',
      email: 'limited-2fa@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const { manualSecret } = await enableTwoFactor(service, user)
    const pendingSession = {
      pending2faUserId: user.id,
      pending2faExpiresAt: Date.now() + 5 * 60_000,
    }

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await client
        .post('/login/2fa')
        .withSession(pendingSession)
        .header('referer', '/login/2fa')
        .form({ code: wrongCodeFor(manualSecret) })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('error', INVALID_CODE_MESSAGE)
    }

    const blocked = await client
      .post('/login/2fa')
      .withSession(pendingSession)
      .header('referer', '/login/2fa')
      .form({ code: wrongCodeFor(manualSecret) })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)
  })
})
