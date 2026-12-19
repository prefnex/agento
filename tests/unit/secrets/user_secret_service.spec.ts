import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import AiProvider from '#models/ai_provider'
import UserKey from '#models/user_key'
import ActivityLog from '#models/activity_log'
import Connection from '#models/connection'
import UserSecretService from '#services/secrets/user_secret_service'
import InvalidSecretException from '#exceptions/secrets/invalid_secret_exception'
import SecretDecryptFailedException from '#exceptions/secrets/secret_decrypt_failed_exception'
import SecretNotFoundException from '#exceptions/secrets/secret_not_found_exception'
import SecretRefusedException from '#exceptions/secrets/secret_refused_exception'

const SECRET_VALUE = 'sk-test-value-0123456789abcdef'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Secrets Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

test.group('UserSecretService (K041)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: create stores only ciphertext+nonce under the wrapped user key, never the plaintext', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-ac1@test.local')

    const secret = await service.create(actorFor(user), {
      label: 'OpenAI key',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })

    // Ciphertext is not the plaintext and does not contain it; nonce present.
    assert.notEqual(secret.ciphertext.toString('utf8'), SECRET_VALUE)
    assert.notInclude(secret.ciphertext.toString('utf8'), SECRET_VALUE)
    assert.equal(secret.nonce.length, 24)

    // Serialization excludes ciphertext/nonce by default (SCR-05).
    const serialized = JSON.stringify(secret.toJSON())
    assert.notInclude(serialized, 'ciphertext')
    assert.notInclude(serialized, 'nonce')
    assert.notInclude(serialized, SECRET_VALUE)

    // The wrapping user key exists (ENC-10): wrapped bytes only, v1 active.
    const userKey = await UserKey.findByOrFail('id', secret.userKeyId)
    assert.equal(userKey.userId, user.id)
    assert.equal(userKey.status, 'active')
    assert.equal(userKey.version, 1)
    assert.isAbove(userKey.wrappedKey.length, 0)
    assert.notInclude(userKey.wrappedKey.toString('utf8'), SECRET_VALUE)

    // Activity entry is metadata-only (SCR-05); the label is not
    // recorded either (K041-R5) — {secretId, kind, allowedHost} only.
    const activity = await ActivityLog.findByOrFail('action', 'secret.created')
    assert.equal(activity.userId, user.id)
    assert.notInclude(JSON.stringify(activity.params), SECRET_VALUE)
    assert.notProperty(activity.params as object, 'label')
    assert.equal((activity.params as { kind?: string }).kind, 'api_key')
  })

  test('AC2: resolveForTool returns the value only for the allowed host, refuses wrong host and expired', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-ac2@test.local')

    const secret = await service.create(actorFor(user), {
      label: 'OpenAI key',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })
    assert.equal(await service.resolveForTool(user.id, secret.id, 'api.openai.com'), SECRET_VALUE)
    assert.equal(
      await service.resolveForTool(user.id, secret.id, 'https://API.openai.com:443/v1/models'),
      SECRET_VALUE
    )

    const hostError = await service.resolveForTool(user.id, secret.id, 'evil.example.com').then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(hostError, SecretRefusedException)
    assert.equal((hostError as SecretRefusedException).reason, 'host_mismatch')

    const expired = await service.create(actorFor(user), {
      label: 'Old token',
      kind: 'oauth_access',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
      expiresAt: DateTime.now().minus({ hours: 1 }).toJSDate(),
    })
    const expiredError = await service.resolveForTool(user.id, expired.id, 'api.openai.com').then(
      () => null,
      (error: unknown) => error
    )
    assert.instanceOf(expiredError, SecretRefusedException)
    assert.equal((expiredError as SecretRefusedException).reason, 'expired')

    // Foreign id reads as not found (existence-hiding), even for the right host.
    const other = await makeUser('secrets-ac2-other@test.local')
    await assert.rejects(
      () => service.resolveForTool(other.id, secret.id, 'api.openai.com'),
      SecretNotFoundException
    )
  })

  test('AC5: password kind does not exist; byok without a provider is refused', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-ac5@test.local')

    await assert.rejects(
      () =>
        service.create(actorFor(user), {
          label: 'Login password',
          kind: 'password' as never,
          allowedHost: 'example.com',
          value: SECRET_VALUE,
        }),
      InvalidSecretException
    )

    await assert.rejects(
      () =>
        service.create(actorFor(user), {
          label: 'BYOK key',
          kind: 'byok',
          allowedHost: 'api.openai.com',
          value: SECRET_VALUE,
        }),
      InvalidSecretException
    )

    await assert.rejects(
      () =>
        service.create(actorFor(user), {
          label: 'Empty',
          kind: 'api_key',
          allowedHost: 'api.openai.com',
          value: '   ',
        }),
      InvalidSecretException
    )
  })

  test('K041-Q2: aiProviderId is byok-only and must name a real provider (422)', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-q2@test.local')
    const provider = await AiProvider.create({
      name: 'Q2 Provider',
      sdkProvider: 'openai',
      apiKeyEncrypted: null,
      enabled: true,
    })

    // Provider binding on a non-byok kind is refused.
    await assert.rejects(
      () =>
        service.create(actorFor(user), {
          label: 'Bound api key',
          kind: 'api_key',
          allowedHost: 'api.openai.com',
          aiProviderId: provider.id,
          value: SECRET_VALUE,
        }),
      InvalidSecretException
    )

    // A nonexistent provider id is a validation-style 422, not a 500 FK.
    const bogusError = await service
      .create(actorFor(user), {
        label: 'Bogus BYOK',
        kind: 'byok',
        allowedHost: 'api.openai.com',
        aiProviderId: '00000000-0000-7000-8000-000000000000',
        value: SECRET_VALUE,
      })
      .then(
        () => null,
        (error: unknown) => error
      )
    assert.instanceOf(bogusError, InvalidSecretException)
    assert.equal((bogusError as InvalidSecretException).status, 422)

    // connectionId stays allowed on any kind (K062: the FK now
    // points at a real connections row).
    const connection = await Connection.create({
      userId: user.id,
      connector: 'gmail',
      externalAccountId: 'ext-secrets-test',
      label: 'me@gmail.com',
      accessLevel: 'read',
      askLevel: null,
      status: 'active',
      grantedScopes: JSON.stringify(['gmail.readonly']),
      connectedAt: DateTime.now(),
    })
    const oauth = await service.create(actorFor(user), {
      label: 'OAuth token',
      kind: 'oauth_access',
      allowedHost: 'oauth.example.com',
      connectionId: connection.id,
      value: SECRET_VALUE,
    })
    assert.equal(oauth.connectionId, connection.id)
  })

  test('K041-R2: a newer valid BYOK secret is not masked by an older expired one', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-r2mask@test.local')
    const provider = await AiProvider.create({
      name: 'R2 Provider',
      sdkProvider: 'openai',
      apiKeyEncrypted: null,
      enabled: true,
    })

    const older = await service.create(actorFor(user), {
      label: 'Expired old key',
      kind: 'byok',
      allowedHost: 'api.openai.com',
      aiProviderId: provider.id,
      value: 'sk-expired-old-value-123456',
      expiresAt: DateTime.now().minus({ hours: 1 }).toJSDate(),
    })
    // Pin the older row's timestamp so newest-first ordering is
    // deterministic even when both creates land in the same millisecond.
    older.createdAt = DateTime.now().minus({ days: 1 })
    await older.save()
    const newer = await service.create(actorFor(user), {
      label: 'Fresh key',
      kind: 'byok',
      allowedHost: 'api.openai.com',
      aiProviderId: provider.id,
      value: SECRET_VALUE,
    })
    assert.notEqual(older.id, newer.id)

    // Newest-first: the valid replacement resolves despite the expired
    // predecessor (and is the row the resolver picks, not the oldest).
    assert.equal(
      await service.resolveByokForProvider(user.id, provider.id, 'api.openai.com'),
      SECRET_VALUE
    )
  })

  test('rotate re-encrypts, stamps rotated_at, keeps the row; delete removes it', async ({
    assert,
  }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-rotate@test.local')

    const secret = await service.create(actorFor(user), {
      label: 'Rotating key',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })
    const firstCiphertext = Buffer.from(secret.ciphertext)
    assert.isNull(secret.rotatedAt ?? null)

    const rotated = await service.rotateValue(actorFor(user), secret.id, 'sk-rotated-new-value-1')
    assert.equal(rotated.id, secret.id)
    assert.notEqual(rotated.ciphertext.toString('hex'), firstCiphertext.toString('hex'))
    assert.isNotNull(rotated.rotatedAt)
    assert.equal(
      await service.resolveForTool(user.id, secret.id, 'api.openai.com'),
      'sk-rotated-new-value-1'
    )

    const activity = await ActivityLog.query().where('action', 'secret.rotated').first()
    assert.notInclude(JSON.stringify(activity?.params ?? {}), 'sk-rotated-new-value-1')

    await service.delete(actorFor(user), secret.id)
    assert.isEmpty(await service.listMetadata(actorFor(user)))
    await assert.rejects(
      () => service.resolveForTool(user.id, secret.id, 'api.openai.com'),
      SecretNotFoundException
    )

    // Foreign rotate/delete are 404s too.
    const foreign = await service.create(actorFor(user), {
      label: 'Mine',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })
    const other = await makeUser('secrets-rotate-other@test.local')
    await assert.rejects(
      () => service.rotateValue(actorFor(other), foreign.id, 'sk-nope-nope-nope-12'),
      SecretNotFoundException
    )
    await assert.rejects(() => service.delete(actorFor(other), foreign.id), SecretNotFoundException)
  })

  test('tampered ciphertext fails closed on resolve (ENC-13)', async ({ assert }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-tamper@test.local')

    const secret = await service.create(actorFor(user), {
      label: 'Tamper target',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })

    const tampered = Buffer.from(secret.ciphertext)
    tampered[tampered.length - 1] = tampered[tampered.length - 1] ^ 0xff
    secret.ciphertext = tampered
    await secret.save()

    await assert.rejects(
      () => service.resolveForTool(user.id, secret.id, 'api.openai.com'),
      SecretDecryptFailedException
    )
  })

  test('resolveByokForProvider honors provider binding, host and expiry', async ({ assert }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-byok@test.local')
    const provider = await AiProvider.create({
      name: 'BYOK Provider',
      sdkProvider: 'openai',
      apiKeyEncrypted: null,
      enabled: true,
    })

    const byok = await service.create(actorFor(user), {
      label: 'My OpenAI key',
      kind: 'byok',
      allowedHost: 'api.openai.com',
      aiProviderId: provider.id,
      value: SECRET_VALUE,
    })
    assert.ok(byok.id)

    assert.equal(
      await service.resolveByokForProvider(user.id, provider.id, 'api.openai.com'),
      SECRET_VALUE
    )
    // Wrong provider host (secret bound elsewhere) → ignored, instance key applies.
    assert.isNull(await service.resolveByokForProvider(user.id, provider.id, 'api.anthropic.com'))
    // Unknown provider → nothing.
    assert.isNull(
      await service.resolveByokForProvider(
        user.id,
        '00000000-0000-7000-8000-000000000000',
        'api.openai.com'
      )
    )

    const wrongHost = await service.create(actorFor(user), {
      label: 'Wrong host BYOK',
      kind: 'byok',
      allowedHost: 'evil.example.com',
      aiProviderId: provider.id,
      value: 'sk-wrong-host-value-123456',
    })
    assert.ok(wrongHost.id)
    // K041-R2: this wrong-host row is now the NEWEST for its provider,
    // so it shadows the older matching one (newest = current intent);
    // pin the wrong-host-only path cleanly with a second provider.
    const provider2 = await AiProvider.create({
      name: 'BYOK Provider 2',
      sdkProvider: 'anthropic',
      apiKeyEncrypted: null,
      enabled: true,
    })
    await service.create(actorFor(user), {
      label: 'Wrong host only',
      kind: 'byok',
      allowedHost: 'evil.example.com',
      aiProviderId: provider2.id,
      value: 'sk-wrong-host-value-123456',
    })
    assert.isNull(await service.resolveByokForProvider(user.id, provider2.id, 'api.anthropic.com'))
  })

  test('listMetadata returns rows without value material in serialization', async ({ assert }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-list@test.local')

    await service.create(actorFor(user), {
      label: 'Listed key',
      kind: 'api_key',
      allowedHost: 'api.openai.com',
      value: SECRET_VALUE,
    })

    const listed = await service.listMetadata(actorFor(user))
    assert.lengthOf(listed, 1)
    const serialized = JSON.stringify(listed[0].toJSON())
    assert.notInclude(serialized, SECRET_VALUE)
    assert.notInclude(serialized, 'ciphertext')
    assert.notInclude(serialized, 'nonce')
    assert.equal(listed[0].label, 'Listed key')
  })
})

/**
 * K041-R1: two concurrent first-secret creates for a fresh user must
 * both succeed and leave exactly one active user key. Like the K035-R1
 * precedent this group runs OUTSIDE the global transaction so each
 * create opens its own real transactions and contends on the mint
 * advisory lock; the user row (and its keys/secrets, via cascade) is
 * deleted afterwards.
 */
test.group('UserSecretService concurrent first mints (K041-R1)', (group) => {
  group.tap((t) => t.timeout(30_000))

  test('parallel first creates both succeed with exactly one active key', async ({ assert }) => {
    const service = await app.container.make(UserSecretService)
    const user = await makeUser('secrets-concurrent@test.local')
    try {
      const actor = actorFor(user)
      const [first, second] = await Promise.all([
        service.create(actor, {
          label: 'First',
          kind: 'api_key',
          allowedHost: 'api.openai.com',
          value: SECRET_VALUE,
        }),
        service.create(actor, {
          label: 'Second',
          kind: 'api_key',
          allowedHost: 'api.openai.com',
          value: 'sk-second-concurrent-value-12',
        }),
      ])

      assert.notEqual(first.id, second.id)
      assert.equal(first.userKeyId, second.userKeyId)

      const keys = await UserKey.query().where('user_id', user.id)
      assert.lengthOf(keys, 1)
      assert.equal(keys[0].status, 'active')

      assert.equal(await service.resolveForTool(user.id, first.id, 'api.openai.com'), SECRET_VALUE)
      assert.equal(
        await service.resolveForTool(user.id, second.id, 'api.openai.com'),
        'sk-second-concurrent-value-12'
      )

      // K041-R6: wrapped key material never serializes out of the model.
      const serializedKey = JSON.stringify(keys[0].toJSON())
      assert.notInclude(serializedKey, 'wrappedKey')
      assert.notInclude(serializedKey, 'nonce')
    } finally {
      await User.query().where('id', user.id).delete()
    }
  })
})
