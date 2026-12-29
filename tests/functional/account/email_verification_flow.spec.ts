import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import AuthToken from '#models/auth_token'
import ActivityLog from '#models/activity_log'
import MailSettingsService from '#services/settings/mail_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import mail from '@adonisjs/mail/services/main'
import { sendEmailJob } from '#jobs/mail/send_email'
import RequireVerifiedEmailMiddleware from '#middleware/require_verified_email_middleware'
import TwoFactorService from '#services/account/two_factor_service'
import { TOTP } from 'otpauth'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const RESENT_MESSAGE = 'Verification email sent. Please check your inbox.'
const VERIFIED_MESSAGE = 'Your email has been verified.'
const INVALID_LINK_MESSAGE = 'This verification link is invalid or has expired.'
const TOO_MANY_MESSAGE = 'Too many attempts. Please wait a moment and try again.'

/**
 * K020 (ACC-08): the first signup becomes instance_admin and must
 * complete 2FA setup before the dashboard funnel lets it through; this
 * spec's dashboard assertions are about the verification gate, so the
 * funnel is satisfied up front.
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

function payloadOf(job: any): any {
  return job.data?.data
}

async function queuedMailJobs(userId: string, messageKey: string): Promise<any[]> {
  const queue = (await app.container.make('queue')) as any
  const jobs = await queue
    .getQueue('outbound')
    .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
  return jobs.filter(
    (job: any) => job.data?.data?.userId === userId && job.data?.data?.messageKey === messageKey
  )
}

async function waitForQueuedMailJobs(
  userId: string,
  messageKey: string,
  count = 1
): Promise<any[]> {
  const deadline = Date.now() + 5_000
  let jobs: any[] = []
  while (Date.now() < deadline) {
    jobs = await queuedMailJobs(userId, messageKey)
    if (jobs.length >= count) return jobs
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for ${count} queued "${messageKey}" job(s) for user ${userId}`)
}

function confirmPathFrom(actionUrl: string): string {
  const url = new URL(actionUrl)
  return `${url.pathname}${url.search}`
}

function actionUrlFromHtml(html: string): string {
  const decoded = html.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  const match = decoded.match(/href="([^"]*\/verify-email\/confirm\/[^"]*)"/)
  if (!match) throw new Error(`No verification actionUrl in email html: ${html}`)
  return match[1]
}

/**
 * Simulates the `mail.send` worker: the job issues a fresh token at send time
 * and renders the verification email, so the signed link only exists in the
 * sent message — never in the queued BullMQ/outbox payload (SCR-05/T401).
 */
async function runQueuedVerifyEmailJob(userId: string, fake: any, index = 0): Promise<string> {
  const rows = await waitForQueuedMailJobs(userId, 'verify_email')
  const payload = payloadOf(rows[index])
  await sendEmailJob.handle(payload, { version: 1, isFinalAttempt: true })
  const sent = fake.messages.sent()
  const html = String(sent[sent.length - 1].nodeMailerMessage.html ?? '')
  return actionUrlFromHtml(html)
}

async function configureMail(cleanup: (fn: () => void) => void): Promise<void> {
  const settingsService = await app.container.make(MailSettingsService)
  const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
  cleanup(restoreEnv)
  cleanup(() => settingsService.clearCache())
}

/** The first account is the admin, verified automatically (ACC-14): sign up after it. */
async function openInstanceWithOwner(): Promise<User> {
  const owner = await User.create({
    fullName: 'Instance Owner',
    email: 'instance-owner@test.local',
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
  const registrationSettings = await app.container.make(RegistrationSettingsService)
  await registrationSettings.setOpen({ userId: owner.id, via: 'admin' }, true)
  return owner
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Email verification flow (K018)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    const settings = await app.container.make(MailSettingsService)
    settings.clearCache()
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC2: signup with mail configured redirects unauthenticated to /verify-email, the dashboard stays closed, and the signed link verifies', async ({
    assert,
    client,
    cleanup,
  }) => {
    await configureMail(cleanup)
    await openInstanceWithOwner()

    const signup = await client
      .post('/signup')
      .form({
        fullName: 'Verify Me',
        email: 'verify-me@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    signup.assertStatus(302)
    signup.assertHeader('location', '/verify-email')
    signup.assertFlashMessage('success', RESENT_MESSAGE)

    const user = await User.findByOrFail('email', 'verify-me@test.local')
    await enableTwoFactor(user)
    // ACC-14/AC4: no auto-login when mail is configured — identical
    // unauthenticated state to a duplicate-email signup.
    signup.assertSessionMissing('auth_web')
    assert.isNull(user.emailVerifiedAt)

    // SCR-05/T401: queued job is tokenless; no token row exists until send.
    const rows = await waitForQueuedMailJobs(user.id, 'verify_email')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].queueName, 'outbound')
    assert.notInclude(JSON.stringify(rows[0].data), '/verify-email/confirm/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')
    assert.isUndefined(payloadOf(rows[0]).params?.actionUrl)
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 0)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedVerifyEmailJob(user.id, fake)
    assert.include(actionUrl, '/verify-email/confirm/')
    assert.include(actionUrl, 'signature=')
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 1)

    const notice = await client.get('/verify-email').withInertia()
    notice.assertStatus(200)
    notice.assertInertiaComponent('auth/verify_email')
    assert.isFalse(notice.inertiaProps.isAuthenticated)

    // ACC-14/IAM-15: before verification a signed-in user only gets the
    // notice page, where resend is available.
    const signedInNotice = await client
      .get('/verify-email')
      .withSession(await authSessionFor(user))
      .withInertia()
    signedInNotice.assertStatus(200)
    assert.isTrue(signedInNotice.inertiaProps.isAuthenticated)

    const dashboard = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .redirects(0)
    dashboard.assertStatus(302)
    dashboard.assertHeader('location', '/verify-email')

    const confirm = await client
      .get(confirmPathFrom(actionUrl))
      .withSession(await authSessionFor(user))
      .redirects(0)
    confirm.assertStatus(302)
    confirm.assertHeader('location', '/dashboard')
    confirm.assertFlashMessage('success', VERIFIED_MESSAGE)

    const verified = await User.findOrFail(user.id)
    assert.isNotNull(verified.emailVerifiedAt)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_verified')
    assert.lengthOf(logs, 1)

    const afterVerification = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    afterVerification.assertStatus(200)
    afterVerification.assertInertiaComponent('chats/index')
  })

  test('AC3: a tampered signature and a second click on the confirm link both fail cleanly', async ({
    assert,
    client,
    cleanup,
  }) => {
    await configureMail(cleanup)
    await openInstanceWithOwner()

    const signup = await client
      .post('/signup')
      .form({
        fullName: 'Tamper Target',
        email: 'tamper@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)
    signup.assertStatus(302)
    signup.assertHeader('location', '/verify-email')
    signup.assertSessionMissing('auth_web')

    const user = await User.findByOrFail('email', 'tamper@test.local')
    const rows = await waitForQueuedMailJobs(user.id, 'verify_email')
    assert.lengthOf(rows, 1)
    assert.notInclude(JSON.stringify(rows[0].data), '/verify-email/confirm/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedVerifyEmailJob(user.id, fake)

    const tamperedUrl = new URL(actionUrl)
    tamperedUrl.searchParams.set('signature', 'bogus-signature')

    const tampered = await client
      .get(confirmPathFrom(tamperedUrl.toString()))
      .withSession(await authSessionFor(user))
      .redirects(0)
    tampered.assertStatus(302)
    tampered.assertHeader('location', '/verify-email')
    tampered.assertFlashMessage('error', INVALID_LINK_MESSAGE)
    const afterTamper = await User.findOrFail(user.id)
    assert.isNull(afterTamper.emailVerifiedAt)

    const tokenRow = await AuthToken.query().where('user_id', user.id).firstOrFail()
    assert.isNull(tokenRow.usedAt)

    const confirm = await client
      .get(confirmPathFrom(actionUrl))
      .withSession(await authSessionFor(user))
      .redirects(0)
    confirm.assertStatus(302)
    confirm.assertHeader('location', '/dashboard')
    const afterConfirm = await User.findOrFail(user.id)
    assert.isNotNull(afterConfirm.emailVerifiedAt)

    const secondClick = await client
      .get(confirmPathFrom(actionUrl))
      .withSession(await authSessionFor(user))
      .redirects(0)
    secondClick.assertStatus(302)
    secondClick.assertHeader('location', '/verify-email')
    secondClick.assertFlashMessage('error', INVALID_LINK_MESSAGE)
    const afterSecondClick = await User.findOrFail(user.id)
    assert.isNotNull(afterSecondClick.emailVerifiedAt)
  })

  test('AC4: duplicate signup with mail configured redirects identically and notices the existing owner', async ({
    assert,
    client,
    cleanup,
  }) => {
    await configureMail(cleanup)

    const existing = await User.create({
      fullName: 'Existing Owner',
      email: 'owner@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })

    // ACC-14: the gate runs before the duplicate-email check, so registration
    // must be open for the duplicate-email path to be reached at all.
    const registrationSettings = await app.container.make(RegistrationSettingsService)
    await registrationSettings.setOpen({ userId: existing.id, via: 'admin' }, true)

    const response = await client
      .post('/signup')
      .form({
        fullName: 'Impersonator',
        email: 'owner@test.local',
        password: 'attacker-password',
        passwordConfirmation: 'attacker-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/verify-email')
    response.assertFlashMessage('success', RESENT_MESSAGE)
    response.assertSessionMissing('auth_web')

    assert.lengthOf(await User.query().where('email', existing.email), 1)
    const reloaded = await User.findOrFail(existing.id)
    assert.equal(reloaded.fullName, 'Existing Owner')
    assert.isNotNull(reloaded.emailVerifiedAt)

    const notices = await waitForQueuedMailJobs(existing.id, 'duplicate_signup_notice')
    assert.lengthOf(notices, 1)
    assert.equal(notices[0].queueName, 'outbound')
    assert.lengthOf(await queuedMailJobs(existing.id, 'verify_email'), 0)

    const notice = await client.get('/verify-email').withInertia()
    notice.assertStatus(200)
    notice.assertInertiaComponent('auth/verify_email')
    assert.isFalse(notice.inertiaProps.isAuthenticated)
  })

  test('resend is rate limited to 5 per hour', async ({ assert, client, cleanup }) => {
    await configureMail(cleanup)

    const user = await User.create({
      fullName: 'Resend Limited',
      email: 'resend-limited@test.local',
      password: 'secret-password',
    })

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await client
        .post('/verify-email/resend')
        .withSession(await authSessionFor(user))
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('success', RESENT_MESSAGE)
    }

    const blocked = await client
      .post('/verify-email/resend')
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)

    const jobs = await waitForQueuedMailJobs(user.id, 'verify_email', 5)
    assert.lengthOf(jobs, 5)
    for (const job of jobs) {
      assert.notInclude(JSON.stringify(job.data), '/verify-email/confirm/')
      assert.notInclude(JSON.stringify(job.data), 'signature=')
      assert.isUndefined(payloadOf(job).params?.actionUrl)
    }
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 0)
    const reloaded = await User.findOrFail(user.id)
    assert.isNull(reloaded.emailVerifiedAt)
  })

  test('RequireVerifiedEmailMiddleware redirects unverified users only when mail is configured', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    let envState: Record<string, unknown> = { ...CONFIGURED_MAIL_ENV }
    const restoreEnv = settingsService.setEnvReaderForTesting(() => envState)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const middleware = await app.container.make(RequireVerifiedEmailMiddleware)

    async function run(user: { emailVerifiedAt: unknown } | null, url = '/dashboard') {
      let nextCalled = false
      let redirectRoute: string | null = null
      const ctx = {
        auth: { user },
        request: { url: () => url },
        response: {
          redirect: () => ({
            withQs: (_value: boolean) => ({
              toRoute: (name: string) => {
                redirectRoute = name
                return `redirect:${name}`
              },
            }),
          }),
        },
      }
      const result = await middleware.handle(ctx as any, async () => {
        nextCalled = true
        return 'next'
      })
      return { result, nextCalled, redirectRoute }
    }

    // Unverified + mail configured: redirected to the notice page.
    const blocked = await run({ emailVerifiedAt: null })
    assert.isFalse(blocked.nextCalled)
    assert.equal(blocked.redirectRoute, 'email_verification.notice')
    assert.equal(blocked.result, 'redirect:email_verification.notice')

    // Verified + mail configured: passes through.
    const verified = await run({ emailVerifiedAt: DateTime.now() })
    assert.isTrue(verified.nextCalled)
    assert.isNull(verified.redirectRoute)

    // Unverified + mail unconfigured: passes through.
    envState = {}
    settingsService.clearCache()
    const unconfigured = await run({ emailVerifiedAt: null })
    assert.isTrue(unconfigured.nextCalled)
    assert.isNull(unconfigured.redirectRoute)
  })
})
