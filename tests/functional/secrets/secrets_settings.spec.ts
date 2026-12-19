import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import UserSecret from '#models/user_secret'
import DeviceService from '#services/account/device_service'

const SECRET_VALUE = 'sk-functional-secret-0123456789'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Secrets Page Tester',
    email,
    password: 'secret-password',
  })
}

test.group('Settings → Secrets page (K041)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC6: guests are turned away from the secrets deep link', async ({ assert, client }) => {
    const response = await client.get('/settings/secrets').redirects(0).withCsrfToken()

    assert.oneOf(response.status(), [401, 302])
    if (response.status() === 302) {
      assert.include(response.header('location') ?? '', 'login')
    }
  })

  test('deep link renders the dashboard with the secrets section and metadata only', async ({
    assert,
    client,
  }) => {
    const user = await createUser('secrets-page-deep@test.local')
    const session = await authSessionFor(user)

    const created = await client
      .post('/settings/secrets')
      .withSession(session)
      .form({
        label: 'OpenAI key',
        kind: 'api_key',
        allowedHost: 'api.openai.com',
        value: SECRET_VALUE,
      })
      .redirects(0)
      .withCsrfToken()
    created.assertStatus(302)

    const page = await client.get('/settings/secrets').withSession(session).withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'secrets')

    const bundle = page.inertiaProps.settingsData.secrets
    assert.lengthOf(bundle.secrets, 1)
    assert.equal(bundle.secrets[0].label, 'OpenAI key')
    assert.equal(bundle.secrets[0].kind, 'api_key')
    assert.equal(bundle.secrets[0].allowedHost, 'api.openai.com')
    assert.isArray(bundle.aiProviders)

    // The value and crypto material appear nowhere in the shared props.
    const serialized = JSON.stringify(page.inertiaProps.settingsData)
    assert.notInclude(serialized, SECRET_VALUE)
    assert.notInclude(serialized, 'ciphertext')
    assert.notInclude(serialized, 'nonce')

    // And the DB row holds ciphertext only.
    const row = await UserSecret.findByOrFail('userId', user.id)
    assert.notInclude(row.ciphertext.toString('utf8'), SECRET_VALUE)
    assert.equal(row.nonce.length, 24)
  })

  test('AC5: a password kind submission is refused by validation (no row created)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('secrets-page-password@test.local')
    const session = await authSessionFor(user)

    const response = await client
      .post('/settings/secrets')
      .withSession(session)
      .form({
        label: 'Login password',
        kind: 'password',
        allowedHost: 'example.com',
        value: SECRET_VALUE,
      })
      .redirects(0)
      .withCsrfToken()

    response.assertStatus(302)
    assert.isNull(await UserSecret.query().where('userId', user.id).first())
  })

  test('rotate replaces the value; blank rotate is a no-op; delete removes the row', async ({
    assert,
    client,
  }) => {
    const user = await createUser('secrets-page-rotate@test.local')
    const session = await authSessionFor(user)

    await client
      .post('/settings/secrets')
      .withSession(session)
      .form({
        label: 'Rotating',
        kind: 'api_key',
        allowedHost: 'api.openai.com',
        value: SECRET_VALUE,
      })
      .redirects(0)
      .withCsrfToken()
    const row = await UserSecret.findByOrFail('userId', user.id)
    assert.isNull(row.rotatedAt)

    // Blank rotate keeps the current value (no-op success).
    await client
      .patch(`/settings/secrets/${row.id}`)
      .withSession(session)
      .form({ value: '' })
      .redirects(0)
      .withCsrfToken()
    const afterBlank = await UserSecret.findByOrFail('id', row.id)
    assert.isNull(afterBlank.rotatedAt)
    assert.equal(afterBlank.ciphertext.toString('hex'), row.ciphertext.toString('hex'))

    // Filled rotate replaces + stamps.
    await client
      .patch(`/settings/secrets/${row.id}`)
      .withSession(session)
      .form({ value: 'sk-rotated-via-settings-123456' })
      .redirects(0)
      .withCsrfToken()
    const afterRotate = await UserSecret.findByOrFail('id', row.id)
    assert.isNotNull(afterRotate.rotatedAt)
    assert.notEqual(afterRotate.ciphertext.toString('hex'), row.ciphertext.toString('hex'))

    // Delete removes it.
    await client
      .delete(`/settings/secrets/${row.id}`)
      .withSession(session)
      .redirects(0)
      .withCsrfToken()
    assert.isNull(await UserSecret.find(row.id))
  })

  test("a foreign user cannot rotate or delete another user's secret", async ({
    assert,
    client,
  }) => {
    const owner = await createUser('secrets-page-owner@test.local')
    const intruder = await createUser('secrets-page-intruder@test.local')
    const ownerSession = await authSessionFor(owner)
    const intruderSession = await authSessionFor(intruder)

    await client
      .post('/settings/secrets')
      .withSession(ownerSession)
      .form({
        label: 'Owner key',
        kind: 'api_key',
        allowedHost: 'api.openai.com',
        value: SECRET_VALUE,
      })
      .redirects(0)
      .withCsrfToken()
    const row = await UserSecret.findByOrFail('userId', owner.id)

    await client
      .patch(`/settings/secrets/${row.id}`)
      .withSession(intruderSession)
      .form({ value: 'sk-stolen-value-1234567890' })
      .redirects(0)
      .withCsrfToken()
    await client
      .delete(`/settings/secrets/${row.id}`)
      .withSession(intruderSession)
      .redirects(0)
      .withCsrfToken()

    const intact = await UserSecret.find(row.id)
    assert.isNotNull(intact)
    assert.equal(intact?.ciphertext.toString('hex'), row.ciphertext.toString('hex'))
  })
})
