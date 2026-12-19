import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import AuthToken from '#models/auth_token'
import ActivityLog from '#models/activity_log'
import MailSettingsService from '#services/settings/mail_settings_service'
import UserRepository from '#repositories/account/user_repository'
import ReauthService from '#services/account/reauth_service'
import mail from '@adonisjs/mail/services/main'
import { sendEmailJob } from '#jobs/mail/send_email'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const SENT_MESSAGE = 'If an account exists for that email, a password reset link is on its way.'
const RESET_SUCCESS_MESSAGE = 'Your password has been reset. Sign in with your new password.'
const RESET_INVALID_MESSAGE = 'This password reset link is invalid or has expired.'
const TOO_MANY_MESSAGE = 'Too many attempts. Please wait a moment and try again.'
const REAUTH_REQUIRED_MESSAGE = 'Please confirm your password to continue.'
const REAUTH_CONFIRMED_MESSAGE = 'Password confirmed.'
const PASSWORD_CHANGED_MESSAGE = 'Your password has been changed.'
const EMAIL_CHANGE_REQUESTED_MESSAGE = 'We sent a confirmation link to your new email address.'
const EMAIL_CHANGED_MESSAGE = 'Your email address has been changed.'
const INVALID_CREDENTIALS_MESSAGE = 'Invalid user credentials'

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

function tokenFromPath(path: string): string {
  const match =
    path.match(/\/reset-password\/([^?]+)/) ?? path.match(/\/confirm-email-change\/([^?]+)/)
  if (!match) throw new Error(`No token in path: ${path}`)
  return match[1]
}

function actionUrlFromHtml(html: string, pathPrefix: string): string {
  const decoded = html.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  const match = decoded.match(new RegExp(`href="([^"]*${pathPrefix}/[^"]*)"`))
  if (!match) throw new Error(`No actionUrl in email html: ${html}`)
  return match[1]
}

async function runQueuedMailJob(
  userId: string,
  messageKey: string,
  fake: any,
  pathPrefix: string,
  index = 0
): Promise<string> {
  const rows = await waitForQueuedMailJobs(userId, messageKey, index + 1)
  const payload = payloadOf(rows[index])
  await sendEmailJob.handle(payload, { version: 1, isFinalAttempt: true })
  const sent = fake.messages.sent()
  const html = String(sent[sent.length - 1].nodeMailerMessage.html ?? '')
  return actionUrlFromHtml(html, pathPrefix)
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Forgot password, reset and re-auth window (K019)', (group) => {
  group.tap((t) => t.timeout(30_000))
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

  test('AC1/AC2: POST /forgot-password answers identically for known and unknown emails, the signed link resets once, and the limiter blocks the 6th request', async ({
    assert,
    client,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Forgot User',
      email: 'forgot-user@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })

    const form = await client.get('/forgot-password').withInertia()
    form.assertStatus(200)
    form.assertInertiaComponent('auth/forgot_password')

    const known = await client
      .post('/forgot-password')
      .header('referer', '/forgot-password')
      .form({ email: user.email })
      .withCsrfToken()
      .redirects(0)
    known.assertStatus(302)
    known.assertHeader('location', '/forgot-password')
    known.assertFlashMessage('success', SENT_MESSAGE)

    // ACC-07: an unregistered email gets the identical response.
    const unknown = await client
      .post('/forgot-password')
      .header('referer', '/forgot-password')
      .form({ email: 'unregistered@test.local' })
      .withCsrfToken()
      .redirects(0)
    unknown.assertStatus(302)
    unknown.assertHeader('location', '/forgot-password')
    unknown.assertFlashMessage('success', SENT_MESSAGE)

    // SCR-05/T401: the queued job carries no raw token or signed URL.
    const rows = await waitForQueuedMailJobs(user.id, 'password_reset')
    assert.lengthOf(rows, 1)
    assert.notInclude(JSON.stringify(rows[0].data), '/reset-password/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')
    assert.isUndefined(payloadOf(rows[0]).params?.actionUrl)
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 0)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedMailJob(user.id, 'password_reset', fake, '/reset-password')
    assert.include(actionUrl, '/reset-password/')
    assert.include(actionUrl, 'signature=')
    const rawToken = tokenFromPath(actionUrl)
    assert.notInclude(JSON.stringify(rows[0].data), rawToken)

    // A tampered signature never reaches the reset form.
    const tampered = new URL(actionUrl)
    tampered.searchParams.set('signature', 'bogus-signature')
    const tamperedResponse = await client.get(confirmPathFrom(tampered.toString())).redirects(0)
    tamperedResponse.assertStatus(302)
    tamperedResponse.assertHeader('location', '/forgot-password')
    tamperedResponse.assertFlashMessage('error', RESET_INVALID_MESSAGE)

    const edit = await client.get(confirmPathFrom(actionUrl)).withInertia()
    edit.assertStatus(200)
    edit.assertInertiaComponent('auth/reset_password')
    assert.equal(edit.inertiaProps.token, rawToken)

    const update = await client
      .post('/reset-password')
      .header('referer', confirmPathFrom(actionUrl))
      .form({
        token: rawToken,
        password: 'new-secret-password',
        passwordConfirmation: 'new-secret-password',
      })
      .withCsrfToken()
      .redirects(0)
    update.assertStatus(302)
    update.assertHeader('location', '/login')
    update.assertFlashMessage('success', RESET_SUCCESS_MESSAGE)

    const users = await app.container.make(UserRepository)
    const verified = await users.verifyCredentials(user.email, 'new-secret-password')
    assert.equal(verified.id, user.id)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_reset')
    assert.lengthOf(logs, 1)

    const notices = await waitForQueuedMailJobs(user.id, 'password_changed_notice')
    assert.lengthOf(notices, 1)

    // Single use: replaying the same token fails cleanly.
    const replay = await client
      .post('/reset-password')
      .form({
        token: rawToken,
        password: 'replay-password',
        passwordConfirmation: 'replay-password',
      })
      .withCsrfToken()
      .redirects(0)
    replay.assertStatus(302)
    replay.assertHeader('location', '/forgot-password')
    replay.assertFlashMessage('error', RESET_INVALID_MESSAGE)
    const stillValid = await users.verifyCredentials(user.email, 'new-secret-password')
    assert.equal(stillValid.id, user.id)

    // IAM-21: passwordResetLimiter allows 5/hour per IP + email; the 6th
    // request for the same email is blocked. One request was already spent
    // above, so four more succeed and the next is throttled.
    for (let attempt = 2; attempt <= 5; attempt++) {
      const response = await client
        .post('/forgot-password')
        .header('referer', '/forgot-password')
        .form({ email: user.email })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('success', SENT_MESSAGE)
    }

    const blocked = await client
      .post('/forgot-password')
      .header('referer', '/forgot-password')
      .form({ email: user.email })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)
  })

  test('AC3: without configured mail, /login hides the reset link and /forgot-password answers 404 (IAM-06)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    let envState: Record<string, unknown> = {}
    const restoreEnv = settingsService.setEnvReaderForTesting(() => envState)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const login = await client.get('/login').withInertia()
    login.assertStatus(200)
    login.assertInertiaComponent('auth/login')
    assert.isFalse(login.inertiaProps.mailConfigured)

    const forgot = await client.get('/forgot-password').withInertia()
    forgot.assertStatus(404)
    forgot.assertInertiaComponent('errors/not_found')

    const send = await client
      .post('/forgot-password')
      .form({ email: 'someone@test.local' })
      .withCsrfToken()
      .redirects(0)
    send.assertStatus(404)

    envState = { ...CONFIGURED_MAIL_ENV }
    settingsService.clearCache()

    const configuredLogin = await client.get('/login').withInertia()
    configuredLogin.assertStatus(200)
    assert.isTrue(configuredLogin.inertiaProps.mailConfigured)

    const configuredForgot = await client.get('/forgot-password').withInertia()
    configuredForgot.assertStatus(200)
    configuredForgot.assertInertiaComponent('auth/forgot_password')
  })

  test('AC4: credential changes reject a stale re-auth window and succeed after POST /settings/reauth (IAM-14)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Reauth Window User',
      email: 'reauth-window@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })
    const users = await app.container.make(UserRepository)
    const reauth = await app.container.make(ReauthService)
    const staleAt = Date.now() - 16 * 60 * 1000

    const securityPage = await client
      .get('/settings/security')
      .withSession(await authSessionFor(user, { reauthenticatedAt: staleAt }))
      .withInertia()
    securityPage.assertStatus(200)
    securityPage.assertInertiaComponent('dashboard')
    assert.equal(securityPage.inertiaProps.settingsSection, 'security')
    assert.isFalse(securityPage.inertiaProps.settingsData.security.reauthFresh)

    const accountPage = await client
      .get('/settings/account')
      .withSession(await authSessionFor(user, { reauthenticatedAt: staleAt }))
      .withInertia()
    accountPage.assertStatus(200)
    assert.isFalse(accountPage.inertiaProps.settingsData.account.reauthFresh)
    assert.isTrue(accountPage.inertiaProps.settingsData.account.mailConfigured)

    // Stale window: password change is rejected before anything changes.
    const stalePassword = await client
      .post('/settings/security/password')
      .withSession(await authSessionFor(user, { reauthenticatedAt: staleAt }))
      .header('referer', '/settings/security')
      .form({
        currentPassword: 'secret-password',
        password: 'new-secret-password',
        passwordConfirmation: 'new-secret-password',
      })
      .withCsrfToken()
      .redirects(0)
    stalePassword.assertStatus(302)
    stalePassword.assertHeader('location', '/settings/security')
    stalePassword.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    await users.verifyCredentials(user.email, 'secret-password')

    // Stale window: email change is rejected and queues nothing.
    const staleEmail = await client
      .post('/settings/account/email')
      .withSession(await authSessionFor(user, { reauthenticatedAt: staleAt }))
      .header('referer', '/settings/account')
      .form({ newEmail: 'changed-address@test.local' })
      .withCsrfToken()
      .redirects(0)
    staleEmail.assertStatus(302)
    staleEmail.assertHeader('location', '/settings/account')
    staleEmail.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    assert.lengthOf(await queuedMailJobs(user.id, 'email_change_confirm'), 0)

    // Wrong password: re-auth fails with the translated credentials error.
    const wrongReauth = await client
      .post('/settings/reauth')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .form({ password: 'not-the-password' })
      .withCsrfToken()
      .redirects(0)
    wrongReauth.assertStatus(302)
    wrongReauth.assertFlashMessage('error', INVALID_CREDENTIALS_MESSAGE)
    assert.isUndefined(wrongReauth.session('reauthenticatedAt'))

    // Correct password: the window opens and is stored in the session.
    const confirmed = await client
      .post('/settings/reauth')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .form({ password: 'secret-password' })
      .withCsrfToken()
      .redirects(0)
    confirmed.assertStatus(302)
    confirmed.assertHeader('location', '/settings/security')
    confirmed.assertFlashMessage('success', REAUTH_CONFIRMED_MESSAGE)
    const freshAt = confirmed.session('reauthenticatedAt')
    assert.isNumber(freshAt)
    assert.isTrue(reauth.isFresh(freshAt))

    // Fresh window: password change succeeds end to end.
    const changed = await client
      .post('/settings/security/password')
      .withSession(await authSessionFor(user, { reauthenticatedAt: freshAt }))
      .header('referer', '/settings/security')
      .form({
        currentPassword: 'secret-password',
        password: 'new-secret-password',
        passwordConfirmation: 'new-secret-password',
      })
      .withCsrfToken()
      .redirects(0)
    changed.assertStatus(302)
    changed.assertHeader('location', '/settings/security')
    changed.assertFlashMessage('success', PASSWORD_CHANGED_MESSAGE)
    await users.verifyCredentials(user.email, 'new-secret-password')

    const changedLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_changed')
    assert.lengthOf(changedLogs, 1)
    assert.lengthOf(await waitForQueuedMailJobs(user.id, 'password_changed_notice'), 1)

    // Fresh window: email change requests the dual alerts (EML-08).
    const requested = await client
      .post('/settings/account/email')
      .withSession(await authSessionFor(user, { reauthenticatedAt: freshAt }))
      .header('referer', '/settings/account')
      .form({ newEmail: 'changed-address@test.local' })
      .withCsrfToken()
      .redirects(0)
    requested.assertStatus(302)
    requested.assertHeader('location', '/settings/account')
    requested.assertFlashMessage('success', EMAIL_CHANGE_REQUESTED_MESSAGE)
    assert.lengthOf(await waitForQueuedMailJobs(user.id, 'email_change_confirm'), 1)
    assert.lengthOf(await waitForQueuedMailJobs(user.id, 'email_change_requested_notice'), 1)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedMailJob(
      user.id,
      'email_change_confirm',
      fake,
      '/confirm-email-change'
    )

    const confirm = await client
      .get(confirmPathFrom(actionUrl))
      .withSession(await authSessionFor(user, { reauthenticatedAt: freshAt }))
      .redirects(0)
    confirm.assertStatus(302)
    confirm.assertHeader('location', '/settings/account')
    confirm.assertFlashMessage('success', EMAIL_CHANGED_MESSAGE)

    const reloaded = await User.findOrFail(user.id)
    assert.equal(reloaded.email, 'changed-address@test.local')
    assert.isNotNull(reloaded.emailVerifiedAt)

    const completions = await waitForQueuedMailJobs(user.id, 'email_change_completed_notice')
    assert.lengthOf(completions, 1)
    assert.equal(payloadOf(completions[0]).params?.oldEmail, 'reauth-window@test.local')
    assert.equal(payloadOf(completions[0]).params?.newEmail, 'changed-address@test.local')

    // IAM-21/R5: reauthLimiter allows 5 attempts per 15 minutes per
    // IP + account. Two attempts were spent above (one wrong, one correct),
    // so three more succeed and the sixth is throttled.
    for (let attempt = 3; attempt <= 5; attempt++) {
      const response = await client
        .post('/settings/reauth')
        .withSession(await authSessionFor(user))
        .header('referer', '/settings/security')
        .form({ password: 'new-secret-password' })
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(302)
      response.assertFlashMessage('success', REAUTH_CONFIRMED_MESSAGE)
    }

    const blocked = await client
      .post('/settings/reauth')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .form({ password: 'new-secret-password' })
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertFlashMessage('error', TOO_MANY_MESSAGE)
  })

  test('R3: POST /settings/account/email answers 404 without mail configured and logs or queues nothing (EML-09)', async ({
    assert,
    client,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'No Mail Email Change',
      email: 'no-mail-email@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })

    const response = await client
      .post('/settings/account/email')
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .form({ newEmail: 'never-sent@test.local' })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
    response.assertStatus(404)
    response.assertInertiaComponent('errors/not_found')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_change_requested')
    assert.lengthOf(logs, 0)
    assert.lengthOf(await queuedMailJobs(user.id, 'email_change_confirm'), 0)
    assert.lengthOf(await queuedMailJobs(user.id, 'email_change_requested_notice'), 0)

    const reloaded = await User.findOrFail(user.id)
    assert.equal(reloaded.email, 'no-mail-email@test.local')
  })
})
