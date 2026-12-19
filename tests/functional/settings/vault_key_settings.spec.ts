import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import UserKey from '#models/user_key'
import ActivityLog from '#models/activity_log'
import DeviceService from '#services/account/device_service'
import UserSecretService from '#services/secrets/user_secret_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'

const SECRET_VALUE = 'sk-functional-vault-0123456789'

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
    fullName: 'Vault Page Tester',
    email,
    password: 'secret-password',
  })
}

/** Setup only: mint the v1 user key through the secrets service. */
async function mintKeyViaSecret(user: User) {
  const secrets = await app.container.make(UserSecretService)
  await secrets.create(
    { userId: user.id, via: 'dashboard' },
    {
      label: 'Vault key mint',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    }
  )
}

test.group('Settings → Security vault key (K048)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: guests are turned away from export and rotate', async ({ assert, client }) => {
    const exported = await client
      .get('/settings/security/vault-key/export')
      .redirects(0)
      .withCsrfToken()
    assert.oneOf(exported.status(), [401, 302])

    const rotated = await client
      .post('/settings/security/vault-key/rotate')
      .form({})
      .redirects(0)
      .withCsrfToken()
    assert.oneOf(rotated.status(), [401, 302])
  })

  test('AC1: stale re-auth refuses export (no bundle, no activity) and rotation (no pending key)', async ({
    assert,
    client,
  }) => {
    resetVaultFilesTableProbe()
    const user = await createUser('vault-page-stale@test.local')
    await mintKeyViaSecret(user)

    const stale = await authSessionFor(user, {
      reauthenticatedAt: Date.now() - 60 * 60 * 1000,
    })

    const exported = await client
      .get('/settings/security/vault-key/export')
      .withSession(stale)
      .redirects(0)
      .withCsrfToken()
    exported.assertStatus(302)
    assert.notInclude(exported.text(), 'userKey')
    assert.isNull(
      await ActivityLog.query().where({ userId: user.id, action: 'vault_key.exported' }).first()
    )

    const rotated = await client
      .post('/settings/security/vault-key/rotate')
      .withSession(stale)
      .form({})
      .redirects(0)
      .withCsrfToken()
    rotated.assertStatus(302)
    assert.isNull(await UserKey.query().where({ userId: user.id, status: 'pending' }).first())
  })

  test('AC1/AC2: fresh export downloads the bundle once; activity has no key material', async ({
    assert,
    client,
  }) => {
    resetVaultFilesTableProbe()
    const user = await createUser('vault-page-export@test.local')
    const session = await authSessionFor(user, { reauthenticatedAt: Date.now() })
    await mintKeyViaSecret(user)

    const response = await client
      .get('/settings/security/vault-key/export')
      .withSession(session)
      .redirects(0)
      .withCsrfToken()

    response.assertStatus(200)
    assert.include(response.header('content-disposition') ?? '', 'attachment')
    assert.include(response.header('cache-control') ?? '', 'no-store')

    const bundle = JSON.parse(response.text()) as {
      formatVersion: number
      userKey: string
      algorithm: string
      wrappedFileKeys: unknown[]
    }
    assert.equal(bundle.formatVersion, 1)
    assert.equal(bundle.algorithm, 'XChaCha20-Poly1305 (libsodium)')
    assert.lengthOf(Buffer.from(bundle.userKey, 'base64'), 32)
    assert.deepEqual(bundle.wrappedFileKeys, [])

    const activity = await ActivityLog.findByOrFail('action', 'vault_key.exported')
    assert.equal(activity.userId, user.id)
    assert.notInclude(JSON.stringify(activity.params), bundle.userKey)
    assert.notInclude(JSON.stringify(activity.params), SECRET_VALUE)
  })

  test('AC4 entry: fresh rotate mints a pending successor; a second rotate is idempotent', async ({
    assert,
    client,
  }) => {
    resetVaultFilesTableProbe()
    const user = await createUser('vault-page-rotate@test.local')
    const session = await authSessionFor(user, { reauthenticatedAt: Date.now() })
    await mintKeyViaSecret(user)

    const first = await client
      .post('/settings/security/vault-key/rotate')
      .withSession(session)
      .form({ reencryptFiles: 'true' })
      .redirects(0)
      .withCsrfToken()
    first.assertStatus(302)

    const pending = await UserKey.query()
      .where({ userId: user.id, status: 'pending' })
      .firstOrFail()
    assert.equal(pending.version, 2)
    const active = await UserKey.query().where({ userId: user.id, status: 'active' }).firstOrFail()
    assert.equal(active.version, 1)

    const second = await client
      .post('/settings/security/vault-key/rotate')
      .withSession(session)
      .form({})
      .redirects(0)
      .withCsrfToken()
    second.assertStatus(302)
    assert.lengthOf(await UserKey.query().where({ userId: user.id, status: 'pending' }).exec(), 1)

    const rotated = await ActivityLog.findByOrFail('action', 'vault_key.rotated')
    assert.equal((rotated.params as { reencryptFiles?: boolean }).reencryptFiles, true)
    assert.notInclude(JSON.stringify(rotated.params), SECRET_VALUE)
  })

  test('security page carries rotation status props and never key material', async ({
    assert,
    client,
  }) => {
    resetVaultFilesTableProbe()
    const user = await createUser('vault-page-props@test.local')
    const session = await authSessionFor(user, { reauthenticatedAt: Date.now() })
    await mintKeyViaSecret(user)

    await client
      .post('/settings/security/vault-key/rotate')
      .withSession(session)
      .form({})
      .redirects(0)
      .withCsrfToken()

    const page = await client.get('/settings/security').withSession(session).withInertia()
    page.assertStatus(200)
    const vaultKey = page.inertiaProps.settingsData.security.vaultKey
    assert.deepEqual(vaultKey, {
      rotationState: 'rotating',
      rotationDone: 0,
      rotationTotal: 1,
      hasVaultFiles: false,
    })

    const serialized = JSON.stringify(page.inertiaProps.settingsData)
    assert.notInclude(serialized, SECRET_VALUE)
    assert.notInclude(serialized, 'ciphertext')
    assert.notInclude(serialized, 'wrappedKey')
  })

  test("a foreign user's rotate/export never touches the owner's key", async ({
    assert,
    client,
  }) => {
    resetVaultFilesTableProbe()
    const owner = await createUser('vault-page-owner2@test.local')
    const intruder = await createUser('vault-page-intruder2@test.local')
    const ownerSession = await authSessionFor(owner, { reauthenticatedAt: Date.now() })
    const intruderSession = await authSessionFor(intruder, { reauthenticatedAt: Date.now() })
    await mintKeyViaSecret(owner)

    // Intruder exports: gets their own freshly minted key, not the owner's.
    const intruderExport = await client
      .get('/settings/security/vault-key/export')
      .withSession(intruderSession)
      .redirects(0)
      .withCsrfToken()
    intruderExport.assertStatus(200)
    const intruderBundle = JSON.parse(intruderExport.text()) as { userKey: string }

    const ownerExport = await client
      .get('/settings/security/vault-key/export')
      .withSession(ownerSession)
      .redirects(0)
      .withCsrfToken()
    const ownerBundle = JSON.parse(ownerExport.text()) as { userKey: string }
    assert.notEqual(intruderBundle.userKey, ownerBundle.userKey)

    // Intruder rotates: only their own pending key appears.
    await client
      .post('/settings/security/vault-key/rotate')
      .withSession(intruderSession)
      .form({})
      .redirects(0)
      .withCsrfToken()
    assert.isNull(await UserKey.query().where({ userId: owner.id, status: 'pending' }).first())
    assert.isNotNull(
      await UserKey.query().where({ userId: intruder.id, status: 'pending' }).first()
    )
  })
})
