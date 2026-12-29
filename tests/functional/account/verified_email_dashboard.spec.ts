import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import Space from '#models/space'
import DeviceService from '#services/account/device_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import EmailVerificationService from '#services/account/email_verification_service'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const NOTICE_PATH = '/verify-email'
const MIGRATION = '../../../database/migrations/1798070000000_verify_instance_admin_emails.js'

async function useMailEnv(
  env: Record<string, string>,
  cleanup: (fn: () => void) => void
): Promise<void> {
  const settings = await app.container.make(MailSettingsService)
  const restoreEnv = settings.setEnvReaderForTesting(() => env)
  settings.clearCache()
  cleanup(restoreEnv)
  cleanup(() => settings.clearCache())
}

async function createUser(email: string, extra: Partial<User> = {}): Promise<User> {
  return User.create({ fullName: 'Someone', email, password: 'secret-password', ...extra })
}

async function sessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

/** Users with a queued verification email, once the one for `expected` is there. */
async function verifyEmailRecipients(expected: string): Promise<string[]> {
  const queue = (await app.container.make('queue')) as any
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const jobs: any[] = await queue
      .getQueue('outbound')
      .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
    const recipients = jobs
      .map((job) => job.data?.data)
      .filter((data) => data?.messageKey === 'verify_email')
      .map((data) => data.userId as string)
    if (recipients.includes(expected)) return recipients
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Timed out waiting for the queued verification email')
}

/** Public pages that send a guest to `/login` for reasons of their own. */
const GUEST_PAGES = ['/signup', '/login/2fa']

/** GET pages without parameters. The SSE stream is left out: it never ends. */
function pagePaths(): string[] {
  return Object.values(router.toJSON())
    .flat()
    .filter((route) => route.methods.includes('GET'))
    .map((route) => route.pattern)
    .filter((pattern) => !/[:*]/.test(pattern) && !pattern.includes('__transmit'))
    .filter((pattern) => !GUEST_PAGES.includes(pattern))
}

test.group('Dashboard closed until the email is verified (K104, ACC-14)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC1: every signed-in page sends an unverified user to the notice', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const session = await sessionFor(await createUser('closed-pages@test.local'))

    const signedInPages: string[] = []
    const open: string[] = []
    for (const path of pagePaths()) {
      const guest = await client.get(path).redirects(0)
      if (guest.header('location') !== '/login') continue
      signedInPages.push(path)

      const response = await client.get(path).withSession(session).redirects(0)
      if (response.header('location') !== NOTICE_PATH) open.push(path)
    }

    assert.includeMembers(signedInPages, ['/dashboard', '/chats', '/tasks', '/vault', '/memory'])
    // The closed-account screen has its own guard and shows no dashboard data.
    assert.deepEqual(open, ['/account/closed'])
  })

  test('AC1: an unverified user cannot store anything', async ({ assert, client, cleanup }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const user = await createUser('closed-actions@test.local')

    const response = await client
      .post('/spaces')
      .withSession(await sessionFor(user))
      .withCsrfToken()
      .form({ name: 'Trip' })
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', NOTICE_PATH)
    assert.lengthOf(await Space.query().where('user_id', user.id), 0)
  })

  test('AC2: an unverified user can resend the link and sign out', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const session = await sessionFor(await createUser('closed-exits@test.local'))

    const resend = await client
      .post('/verify-email/resend')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    resend.assertFlashMessage('success', 'Verification email sent. Please check your inbox.')

    const logout = await client.post('/logout').withSession(session).withCsrfToken().redirects(0)
    assert.notEqual(logout.header('location'), NOTICE_PATH)
    logout.assertSessionMissing('auth_web')
  })

  test('AC2: the link can be resent while 2FA is mandatory for everyone (ACC-08)', async ({
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const user = await createUser('closed-2fa@test.local')
    const security = await app.container.make(SecuritySettingsService)
    await security.save({ userId: user.id, via: 'admin' }, { requireTwoFactorForAll: true })

    const resend = await client
      .post('/verify-email/resend')
      .withSession(await sessionFor(user))
      .withCsrfToken()
      .redirects(0)

    resend.assertFlashMessage('success', 'Verification email sent. Please check your inbox.')
  })

  test('AC2: an unverified user whose account is closed can still reopen it', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const user = await createUser('closed-account@test.local', { status: 'closed' })
    const session = await sessionFor(user)

    const screen = await client.get('/account/closed').withSession(session).redirects(0)
    screen.assertStatus(200)

    const reopen = await client
      .post('/account/reopen')
      .withSession(session)
      .withCsrfToken()
      .redirects(0)
    assert.notEqual(reopen.header('location'), NOTICE_PATH)
  })

  test('AC3: opening the link opens the dashboard', async ({ client, cleanup }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)
    const user = await createUser('opened@test.local')
    const session = await sessionFor(user)
    const verification = await app.container.make(EmailVerificationService)
    const link = new URL(await verification.issueFreshVerificationLink(user.id))
    await client.get(`${link.pathname}${link.search}`).withSession(session).redirects(0)

    const dashboard = await client.get('/dashboard').withSession(session).redirects(0)
    dashboard.assertHeader('location', '/chats')
  })

  test('AC4: with mail configured the first sign-up is a verified admin who gets no link', async ({
    assert,
    client,
    cleanup,
  }) => {
    await useMailEnv(CONFIGURED_MAIL_ENV, cleanup)

    const signup = await client
      .post('/signup')
      .form({
        fullName: 'First Admin',
        email: 'first-admin@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)
    signup.assertHeader('location', '/dashboard')

    const admin = await User.findByOrFail('email', 'first-admin@test.local')
    assert.equal(admin.role, 'instance_admin')
    assert.isNotNull(admin.emailVerifiedAt)
    // A later verification email reaches the queue; the admin's never does.
    const other = await createUser('later-user@test.local')
    const verification = await app.container.make(EmailVerificationService)
    await verification.resend({ userId: other.id, via: 'dashboard' })
    assert.deepEqual(await verifyEmailRecipients(other.id), [other.id])

    // Next stop is the admin 2FA setup (ACC-08), not the verify-email page.
    const dashboard = await client
      .get('/dashboard')
      .withSession(await sessionFor(admin))
      .redirects(0)
    dashboard.assertHeader('location', '/settings/security')
  })

  test('AC5: the migration verifies existing admins only', async ({ assert }) => {
    const admin = await createUser('old-admin@test.local', { role: 'instance_admin' })
    const verifiedAt = DateTime.fromISO('2026-01-02T03:04:05Z')
    const verifiedAdmin = await createUser('verified-admin@test.local', {
      role: 'instance_admin',
      emailVerifiedAt: verifiedAt,
    })
    const user = await createUser('old-user@test.local')

    const { default: Migration } = await import(MIGRATION)
    await new Migration(db.connection(), 'verify_instance_admin_emails', false).execUp()

    await Promise.all([admin.refresh(), verifiedAdmin.refresh(), user.refresh()])
    assert.isNotNull(admin.emailVerifiedAt)
    assert.equal(verifiedAdmin.emailVerifiedAt?.toMillis(), verifiedAt.toMillis())
    assert.isNull(user.emailVerifiedAt)
  })

  test('AC6: without instance mail nobody is sent to the notice', async ({ client, cleanup }) => {
    await useMailEnv({}, cleanup)
    const session = await sessionFor(await createUser('no-mail@test.local'))

    const dashboard = await client.get('/dashboard').withSession(session).redirects(0)
    dashboard.assertHeader('location', '/chats')
  })
})
