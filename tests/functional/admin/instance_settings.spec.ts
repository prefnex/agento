import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import mail from '@adonisjs/mail/services/main'
import { DateTime } from 'luxon'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import ActivityLog from '#models/activity_log'
import InstanceSetting from '#models/instance_setting'
import AdminExtensions, { type AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type { Actor } from '#services/actor'
import GeneralSettingsService from '#services/settings/general_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import TwoFactorService from '#services/account/two_factor_service'
import { TOTP } from 'otpauth'

class CustomAdminExtensions extends AdminExtensions {
  constructor(private customPages: readonly AdminExtensionPage[]) {
    super()
  }

  async pages(_actor: Actor): Promise<readonly AdminExtensionPage[]> {
    return this.customPages
  }
}

/**
 * K020 (ACC-08): instance admins must complete 2FA setup before the
 * dashboard funnel lets them through, so admin fixtures enable it here.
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

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Instance settings admin (K017)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    mail.restore()
    const general = await app.container.make(GeneralSettingsService)
    general.clearCache()
    const mailSettings = await app.container.make(MailSettingsService)
    mailSettings.clearCache()
  })

  test('AC3: regular user receives 403 on GET /admin/instance and PATCH /admin/instance/*', async ({
    client,
  }) => {
    const regularUser = await User.create({
      fullName: 'Regular User',
      email: 'instance-regular@test.local',
      password: 'secret-password',
      role: 'user',
    })

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(regularUser))
      .withInertia()
    page.assertStatus(403)
    page.assertInertiaComponent('errors/forbidden')

    const patches: Array<{ url: string; form: Record<string, unknown> }> = [
      { url: '/admin/instance/general', form: { productName: 'Nope' } },
      { url: '/admin/instance/registration', form: { open: true } },
      {
        url: '/admin/instance/legal',
        form: {
          minimumAge: 18,
          requireTerms: false,
          termsVersion: '',
          termsUrl: '',
          privacyUrl: '',
          changeSummaryAr: '',
          changeSummaryEn: '',
        },
      },
      {
        url: '/admin/instance/mail',
        form: {
          transport: 'smtp',
          host: 'smtp.example.test',
          fromName: 'Agento',
          fromAddress: 'no-reply@agento.test',
        },
      },
    ]

    for (const { url, form } of patches) {
      const response = await client
        .patch(url)
        .withSession(await authSessionFor(regularUser))
        .form(form)
        .withCsrfToken()
        .redirects(0)
      response.assertStatus(403)
    }

    const testMail = await client
      .post('/admin/instance/mail/test')
      .withSession(await authSessionFor(regularUser))
      .form({ toAddress: 'probe@example.test' })
      .withCsrfToken()
      .redirects(0)
    testMail.assertStatus(403)
  })

  test('AC4: instance_admin updates product name, registration and legal settings with activity logs', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'instance-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const initial = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    initial.assertStatus(200)
    initial.assertInertiaComponent('admin/instance')
    assert.deepEqual(initial.inertiaProps.can, { manageInstance: true })
    assert.equal(initial.inertiaProps.productName, 'Agento')
    assert.deepEqual(initial.inertiaProps.general, { productName: 'Agento' })
    assert.deepEqual(initial.inertiaProps.registration, { open: false })

    const general = await client
      .patch('/admin/instance/general')
      .withSession(await authSessionFor(admin))
      .form({ productName: 'Acme HQ' })
      .withCsrfToken()
      .redirects(0)
    general.assertStatus(302)

    const generalRow = await InstanceSetting.findOrFail('general')
    assert.deepEqual(generalRow.value, { productName: 'Acme HQ' })

    const generalLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.general_updated')
    assert.lengthOf(generalLogs, 1)
    assert.deepEqual(generalLogs[0].params, { productName: 'Acme HQ' })

    const afterGeneral = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    assert.equal(afterGeneral.inertiaProps.productName, 'Acme HQ')

    const registration = await client
      .patch('/admin/instance/registration')
      .withSession(await authSessionFor(admin))
      .form({ open: true })
      .withCsrfToken()
      .redirects(0)
    registration.assertStatus(302)

    const registrationRow = await InstanceSetting.findOrFail('registration')
    assert.deepEqual(registrationRow.value, { open: true })

    const registrationLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.registration_updated')
    assert.lengthOf(registrationLogs, 1)
    assert.deepEqual(registrationLogs[0].params, { open: true })

    const legal = await client
      .patch('/admin/instance/legal')
      .withSession(await authSessionFor(admin))
      .form({
        minimumAge: 21,
        requireTerms: true,
        termsVersion: '2026-01',
        termsUrl: 'https://example.com/terms',
        privacyUrl: 'https://example.com/privacy',
        changeSummaryAr: 'Arabic summary',
        changeSummaryEn: 'English summary',
      })
      .withCsrfToken()
      .redirects(0)
    legal.assertStatus(302)

    const legalRow = await InstanceSetting.findOrFail('legal')
    assert.deepEqual(legalRow.value, {
      minimumAge: 21,
      requireTerms: true,
      termsVersion: '2026-01',
      termsUrl: 'https://example.com/terms',
      privacyUrl: 'https://example.com/privacy',
      changeSummary: { ar: 'Arabic summary', en: 'English summary' },
    })

    const legalLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.legal_updated')
    assert.lengthOf(legalLogs, 1)
  })

  test('AC4: instance_admin saves mail settings without leaking the secret, and sends a test email', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Mail Admin',
      email: 'instance-mail-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const unconfigured = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    unconfigured.assertStatus(200)
    assert.equal(unconfigured.inertiaProps.mailConfigured, false)
    assert.deepEqual(unconfigured.inertiaProps.mail, { configured: false })

    const fake = mail.fake()
    const rawSecret = 'super-secret-instance-mail-token-4242'

    const saved = await client
      .patch('/admin/instance/mail')
      .withSession(await authSessionFor(admin))
      .form({
        transport: 'smtp',
        host: 'smtp.example.test',
        port: 587,
        secure: true,
        user: 'mailer',
        secret: rawSecret,
        fromName: 'Agento Security',
        fromAddress: 'security@agento.test',
      })
      .withCsrfToken()
      .redirects(0)
    saved.assertStatus(302)

    const mailLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.mail_updated')
    assert.lengthOf(mailLogs, 1)

    const configured = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    configured.assertStatus(200)
    assert.equal(configured.inertiaProps.mailConfigured, true)
    assert.equal(configured.inertiaProps.mail.configured, true)
    if (configured.inertiaProps.mail.configured) {
      assert.equal(configured.inertiaProps.mail.hasSecret, true)
      assert.equal(configured.inertiaProps.mail.host, 'smtp.example.test')
    }
    assert.isFalse(
      JSON.stringify(configured.inertiaProps).includes(rawSecret),
      'mail secret leaked into Inertia props'
    )
    assert.notProperty(configured.inertiaProps.mail, 'secret')

    const rendered = await client.get('/admin/instance').withSession(await authSessionFor(admin))
    rendered.assertStatus(200)
    assert.isFalse(rendered.text().includes(rawSecret), 'mail secret leaked into HTML')

    const testMail = await client
      .post('/admin/instance/mail/test')
      .withSession(await authSessionFor(admin))
      .form({ toAddress: 'probe@example.test' })
      .withCsrfToken()
      .redirects(0)
    testMail.assertStatus(302)
    assert.equal(testMail.flashMessage('success'), 'Test email sent.')
    fake.messages.assertSentCount(1)
    fake.messages.assertSent({ to: 'probe@example.test' })
  })

  test('AC5: extension pages from AdminExtensions are included in the instance props', async ({
    assert,
    client,
    cleanup,
  }) => {
    const original = await app.container.make(AdminExtensions)
    cleanup(() => {
      app.container.singleton(AdminExtensions, () => original)
    })

    const customPages: AdminExtensionPage[] = [
      {
        key: 'custom-page',
        labelKey: 'admin.title',
        routeName: 'admin.instance.show',
        icon: 'settings',
        section: 'extra',
      },
    ]
    app.container.singleton(AdminExtensions, () => new CustomAdminExtensions(customPages))

    const admin = await User.create({
      fullName: 'Extension Admin',
      email: 'instance-extensions@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    assert.deepEqual(page.inertiaProps.extensionPages, customPages)
  })

  test('AC3: GET /admin redirects the instance admin to the instance settings screen', async ({
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Redirect Admin',
      email: 'instance-redirect@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const response = await client
      .get('/admin')
      .withSession(await authSessionFor(admin))
      .redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/admin/instance')
  })

  test('AC4: MAIL_* environment override is reported as source env on GET /admin/instance', async ({
    assert,
    client,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Env Mail Admin',
      email: 'instance-env-mail@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
      status: 'active',
    })
    await enableTwoFactor(admin)

    const mailSettings = await app.container.make(MailSettingsService)
    const restoreEnv = mailSettings.setEnvReaderForTesting(() => ({
      transport: 'resend',
      fromName: 'Env Sender',
      fromAddress: 'env@agento.test',
      secret: 're_env_secret_token',
    }))
    cleanup(async () => {
      restoreEnv()
      mailSettings.clearCache()
    })

    const page = await client
      .get('/admin/instance')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    assert.equal(page.inertiaProps.mailConfigured, true)
    assert.equal(page.inertiaProps.mail.configured, true)
    if (page.inertiaProps.mail.configured) {
      assert.equal(page.inertiaProps.mail.source, 'env')
      assert.equal(page.inertiaProps.mail.transport, 'resend')
      assert.equal(page.inertiaProps.mail.fromAddress, 'env@agento.test')
      assert.equal(page.inertiaProps.mail.hasSecret, true)
    }
    assert.isFalse(
      JSON.stringify(page.inertiaProps).includes('re_env_secret_token'),
      'env mail secret leaked into Inertia props'
    )
  })
})
