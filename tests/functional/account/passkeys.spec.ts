import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import env from '#start/env'
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import Passkey from '#models/passkey'
import PasskeyService from '#services/account/passkey_service'
import TwoFactorService from '#services/account/two_factor_service'

const PASSWORD = 'secret-password'
const INVALID_PASSKEY_MESSAGE = 'That passkey response is invalid or has expired. Try again.'
const REAUTH_REQUIRED_MESSAGE = 'Please confirm your password to continue.'

function actorFor(userId: string) {
  return { userId, via: 'dashboard' as const }
}

function rpId(): string {
  return new URL(env.get('APP_URL')).hostname
}

function origin(): string {
  return new URL(env.get('APP_URL')).origin
}

async function enableTwoFactor(service: TwoFactorService, user: User): Promise<void> {
  const setup = await service.beginSetup(actorFor(user.id), Date.now())
  await service.confirmSetup(
    actorFor(user.id),
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

async function registerViaService(
  service: PasskeyService,
  user: User,
  authenticator: FakeAuthenticator
): Promise<Passkey> {
  const sessionId = randomBytes(16).toString('hex')
  const options = await service.generateRegistrationOptions(
    actorFor(user.id),
    sessionId,
    Date.now()
  )
  const response = authenticator.createCredential({ challenge: options.challenge })
  return service.verifyRegistration(
    actorFor(user.id),
    sessionId,
    response,
    'Service key',
    Date.now()
  )
}
function b64url(data: Buffer | Uint8Array): string {
  return Buffer.from(data).toString('base64url')
}

function sha256(data: Buffer | string): Buffer {
  return createHash('sha256').update(data).digest()
}

function cborHead(major: number, arg: number): Buffer {
  const mt = major << 5
  if (arg < 24) return Buffer.from([mt | arg])
  if (arg < 256) return Buffer.from([mt | 24, arg])
  if (arg < 65_536) {
    const b = Buffer.alloc(3)
    b[0] = mt | 25
    b.writeUInt16BE(arg, 1)
    return b
  }
  const b = Buffer.alloc(5)
  b[0] = mt | 26
  b.writeUInt32BE(arg, 1)
  return b
}

/** Minimal CBOR encoder for the shapes a WebAuthn attestation needs. */
function cborEncode(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([cborHead(2, value.length), value])
  }
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8')
    return Buffer.concat([cborHead(3, bytes.length), bytes])
  }
  if (typeof value === 'number') {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value)
  }
  if (Array.isArray(value)) {
    return Buffer.concat([cborHead(4, value.length), ...value.map((item) => cborEncode(item))])
  }
  if (value instanceof Map) {
    const parts: Buffer[] = [cborHead(5, value.size)]
    for (const [key, entry] of value) {
      parts.push(cborEncode(key), cborEncode(entry))
    }
    return Buffer.concat(parts)
  }
  throw new Error(`Unsupported CBOR value: ${typeof value}`)
}

/**
 * A software WebAuthn authenticator (fmt "none" attestation + ES256
 * assertions) so service tests exercise the real SimpleWebAuthn
 * verification path instead of mocking it.
 */
class FakeAuthenticator {
  readonly credentialId = randomBytes(32)
  private readonly keyPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  private counter = 0

  createCredential(options: {
    challenge: string
    rpId?: string
    origin?: string
  }): Record<string, unknown> {
    const jwk = this.keyPair.publicKey.export({ format: 'jwk' })
    const coseKey = cborEncode(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x as string, 'base64url')],
        [-3, Buffer.from(jwk.y as string, 'base64url')],
      ])
    )

    const signCount = Buffer.alloc(4)
    signCount.writeUInt32BE(this.counter, 0)
    const credIdLength = Buffer.alloc(2)
    credIdLength.writeUInt16BE(this.credentialId.length, 0)
    // Flags: user present | user verified | attested credential data.
    const authData = Buffer.concat([
      sha256(options.rpId ?? rpId()),
      Buffer.from([0x45]),
      signCount,
      Buffer.alloc(16),
      credIdLength,
      this.credentialId,
      coseKey,
    ])
    const attestationObject = cborEncode(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ])
    )
    const clientData = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: options.challenge,
        origin: options.origin ?? origin(),
        crossOrigin: false,
      })
    )

    return {
      id: b64url(this.credentialId),
      rawId: b64url(this.credentialId),
      type: 'public-key',
      response: {
        attestationObject: b64url(attestationObject),
        clientDataJSON: b64url(clientData),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    }
  }

  getAssertion(
    options: { challenge: string; rpId?: string; origin?: string },
    counterOverride?: number
  ): Record<string, unknown> {
    this.counter = counterOverride ?? this.counter + 1
    const signCount = Buffer.alloc(4)
    signCount.writeUInt32BE(this.counter, 0)
    // Flags: user present | user verified (no attested credential data).
    const authData = Buffer.concat([sha256(options.rpId ?? rpId()), Buffer.from([0x05]), signCount])
    const clientData = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: options.challenge,
        origin: options.origin ?? origin(),
        crossOrigin: false,
      })
    )
    // WebAuthn EC2 signatures are ASN.1 DER encoded (SimpleWebAuthn unwraps).
    const signature = cryptoSign('sha256', Buffer.concat([authData, sha256(clientData)]), {
      key: this.keyPair.privateKey,
      dsaEncoding: 'der',
    })

    return {
      id: b64url(this.credentialId),
      rawId: b64url(this.credentialId),
      type: 'public-key',
      response: {
        authenticatorData: b64url(authData),
        clientDataJSON: b64url(clientData),
        signature: b64url(signature),
        userHandle: null,
      },
      clientExtensionResults: {},
    }
  }
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Passkeys over HTTP (K021)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC2: register a passkey over HTTP, then sign in passwordlessly; a replayed assertion fails', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Http Passkey User',
      email: 'http-passkey@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const authenticator = new FakeAuthenticator()
    const authSession = await authSessionFor(user, { reauthenticatedAt: Date.now() })

    const optionsResponse = await client
      .post('/settings/security/passkeys/options')
      .withSession(authSession)
      .withCsrfToken()
      .redirects(0)
    optionsResponse.assertStatus(200)
    const options = optionsResponse.body() as { challenge: string; rp: { id: string } }
    assert.isString(options.challenge)
    assert.equal(options.rp.id, rpId())
    const registrationScope = optionsResponse.session('passkeyCeremony:registration') as string
    assert.isString(registrationScope)

    const credential = authenticator.createCredential({ challenge: options.challenge })
    const registered = await client
      .post('/settings/security/passkeys')
      .withSession({ ...authSession, 'passkeyCeremony:registration': registrationScope })
      .json({ name: 'Phone fingerprint', response: credential })
      .withCsrfToken()
      .redirects(0)
    registered.assertStatus(200)

    const row = await Passkey.query().where('user_id', user.id).first()
    assert.isNotNull(row)
    assert.equal(row!.name, 'Phone fingerprint')

    const authOptionsResponse = await client
      .post('/login/passkey/options')
      .withSession({})
      .withCsrfToken()
      .redirects(0)
    authOptionsResponse.assertStatus(200)
    const authOptions = authOptionsResponse.body() as { challenge: string }
    const authenticationScope = authOptionsResponse.session(
      'passkeyCeremony:authentication'
    ) as string
    const assertion = authenticator.getAssertion({ challenge: authOptions.challenge })

    const verified = await client
      .post('/login/passkey/verify')
      .withSession({ 'passkeyCeremony:authentication': authenticationScope })
      .json({ response: assertion })
      .withCsrfToken()
      .redirects(0)
    verified.assertStatus(200)
    verified.assertSession('auth_web', user.id)

    // IAM-09: replaying the same assertion fails (challenge consumed).
    const replay = await client
      .post('/login/passkey/verify')
      .withSession({ 'passkeyCeremony:authentication': authenticationScope })
      .json({ response: assertion })
      .withCsrfToken()
      .redirects(0)
    replay.assertStatus(302)
    replay.assertFlashMessage('error', INVALID_PASSKEY_MESSAGE)
  })

  test('AC4: a passkey sign-in started from /login/2fa clears the pending-2FA session (ACC-09)', async ({
    assert,
    client,
  }) => {
    const user = await User.create({
      fullName: 'Pending Passkey User',
      email: 'pending-passkey@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const passkeys = await app.container.make(PasskeyService)
    const twoFactor = await app.container.make(TwoFactorService)
    const authenticator = new FakeAuthenticator()
    await registerViaService(passkeys, user, authenticator)
    await enableTwoFactor(twoFactor, user)

    const login = await client
      .post('/login')
      .form({ email: user.email, password: PASSWORD })
      .withCsrfToken()
      .redirects(0)
    login.assertHeader('location', '/login/2fa')
    assert.equal(login.session('pending2faUserId'), user.id)
    const pendingSession = {
      pending2faUserId: login.session('pending2faUserId') as string,
      pending2faExpiresAt: login.session('pending2faExpiresAt') as number,
    }

    // The pending wall allowlists the passkey ceremony routes.
    const optionsResponse = await client
      .post('/login/passkey/options')
      .withSession(pendingSession)
      .withCsrfToken()
      .redirects(0)
    optionsResponse.assertStatus(200)
    const authOptions = optionsResponse.body() as { challenge: string }
    const authenticationScope = optionsResponse.session('passkeyCeremony:authentication') as string
    const assertion = authenticator.getAssertion({ challenge: authOptions.challenge })

    const verified = await client
      .post('/login/passkey/verify')
      .withSession({ ...pendingSession, 'passkeyCeremony:authentication': authenticationScope })
      .json({ response: assertion })
      .withCsrfToken()
      .redirects(0)
    verified.assertStatus(200)
    verified.assertSession('auth_web', user.id)
    assert.isUndefined(verified.session('pending2faUserId'))
    assert.isUndefined(verified.session('pending2faExpiresAt'))
  })

  test("AC3: deleting another user's passkey is 404, a stale window is refused, and a fresh delete removes the row", async ({
    assert,
    client,
  }) => {
    const owner = await User.create({
      fullName: 'Delete Owner',
      email: 'delete-owner@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const other = await User.create({
      fullName: 'Delete Other',
      email: 'delete-other@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const passkeys = await app.container.make(PasskeyService)
    const created = await registerViaService(passkeys, owner, new FakeAuthenticator())
    const staleAt = Date.now() - 16 * 60_000

    const foreign = await client
      .delete(`/settings/security/passkeys/${created.id}`)
      .withSession(await authSessionFor(other, { reauthenticatedAt: Date.now() }))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    foreign.assertStatus(404)
    assert.isNotNull(await Passkey.find(created.id))

    const stale = await client
      .delete(`/settings/security/passkeys/${created.id}`)
      .withSession(await authSessionFor(owner, { reauthenticatedAt: staleAt }))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    stale.assertStatus(302)
    stale.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
    assert.isNotNull(await Passkey.find(created.id))

    const deleted = await client
      .delete(`/settings/security/passkeys/${created.id}`)
      .withSession(await authSessionFor(owner, { reauthenticatedAt: Date.now() }))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    deleted.assertStatus(302)
    assert.isNull(await Passkey.find(created.id))
  })

  test('IAM-14: registration options require a fresh re-auth window', async ({ client }) => {
    const user = await User.create({
      fullName: 'No Reauth User',
      email: 'no-reauth@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const response = await client
      .post('/settings/security/passkeys/options')
      .withSession(await authSessionFor(user))
      .header('referer', '/settings/security')
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    response.assertFlashMessage('error', REAUTH_REQUIRED_MESSAGE)
  })
})
