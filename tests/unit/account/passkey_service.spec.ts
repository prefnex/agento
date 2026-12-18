import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import env from '#start/env'
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto'
import { DateTime } from 'luxon'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import PasskeyService from '#services/account/passkey_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import PasskeyRepository from '#repositories/account/passkey_repository'
import ReauthService, { REAUTH_WINDOW_MS } from '#services/account/reauth_service'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import InvalidPasskeyException from '#exceptions/account/invalid_passkey_exception'
import PasskeyNotFoundException from '#exceptions/account/passkey_not_found_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const PASSWORD = 'secret-password'

function rpId(): string {
  return new URL(env.get('APP_URL')).hostname
}

function origin(): string {
  return new URL(env.get('APP_URL')).origin
}

async function captureRejection(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn()
  } catch (error: any) {
    return error
  }
  throw new Error('Expected operation to reject, but it succeeded')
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
    const delay = Promise.withResolvers<void>()
    setTimeout(delay.resolve, 50)
    await delay.promise
  }
  throw new Error(`Timed out waiting for ${count} queued "${messageKey}" job(s) for user ${userId}`)
}

function actorFor(userId: string) {
  return { userId, via: 'dashboard' as const }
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

async function registerPasskey(
  service: PasskeyService,
  user: User,
  authenticator: FakeAuthenticator,
  sessionId: string,
  name = 'Laptop fingerprint'
) {
  const options = await service.generateRegistrationOptions(
    actorFor(user.id),
    sessionId,
    Date.now()
  )
  const response = authenticator.createCredential({ challenge: options.challenge })
  return service.verifyRegistration(actorFor(user.id), sessionId, response, name, Date.now())
}

test.group('Passkey service (K021)', (group) => {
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

  test('AC1/AC2: registration stores the credential, sign-in verifies the assertion and advances the counter, challenges are single-use', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Passkey User',
      email: 'passkey-user@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(PasskeyService)
    const passkeys = await app.container.make(PasskeyRepository)
    const authenticator = new FakeAuthenticator()
    const sessionId = randomBytes(16).toString('hex')

    const created = await registerPasskey(service, user, authenticator, sessionId)
    assert.equal(created.userId, user.id)
    assert.equal(created.name, 'Laptop fingerprint')
    assert.equal(Number(created.signCount), 0)
    assert.equal(b64url(created.credentialId), b64url(authenticator.credentialId))

    // Replaying the registration response against the consumed challenge fails.
    const replayRegister = await captureRejection(() =>
      service.verifyRegistration(
        actorFor(user.id),
        sessionId,
        authenticator.createCredential({ challenge: 'whatever' }),
        'Again',
        Date.now()
      )
    )
    assert.instanceOf(replayRegister, InvalidPasskeyException)

    // IAM-14/EML-07/P018: logged and alert queued without secrets.
    const addedLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.passkey_added')
    assert.lengthOf(addedLogs, 1)
    const notices = await waitForQueuedMailJobs(user.id, 'security_notice')
    assert.lengthOf(notices, 1)

    const loginSession = randomBytes(16).toString('hex')
    const authOptions = await service.generateAuthenticationOptions(loginSession)
    const assertion = authenticator.getAssertion({ challenge: authOptions.challenge })
    const signedIn = await service.verifyAuthentication(loginSession, assertion)
    assert.equal(signedIn.id, user.id)

    const row = await passkeys.findByCredentialId(authenticator.credentialId)
    assert.isNotNull(row)
    assert.equal(Number(row!.signCount), 1)
    assert.isNotNull(row!.lastUsedAt)

    // IAM-09: the same assertion cannot be spent twice.
    const replay = await captureRejection(() =>
      service.verifyAuthentication(loginSession, assertion)
    )
    assert.instanceOf(replay, InvalidPasskeyException)

    const signinLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.signed_in_passkey')
    assert.lengthOf(signinLogs, 1)
  })

  test('IAM-09: wrong RP ID or origin is rejected at registration and authentication', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Rp User',
      email: 'rp-user@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(PasskeyService)
    const authenticator = new FakeAuthenticator()
    const sessionId = randomBytes(16).toString('hex')

    const options = await service.generateRegistrationOptions(
      actorFor(user.id),
      sessionId,
      Date.now()
    )
    const wrongRp = authenticator.createCredential({
      challenge: options.challenge,
      rpId: 'evil.example',
    })
    const rpFailure = await captureRejection(() =>
      service.verifyRegistration(actorFor(user.id), sessionId, wrongRp, 'Bad RP', Date.now())
    )
    assert.instanceOf(rpFailure, InvalidPasskeyException)

    // The failed attempt consumed the challenge; a fresh one is required.
    const options2 = await service.generateRegistrationOptions(
      actorFor(user.id),
      sessionId,
      Date.now()
    )
    const wrongOrigin = authenticator.createCredential({
      challenge: options2.challenge,
      origin: 'https://evil.example',
    })
    const originFailure = await captureRejection(() =>
      service.verifyRegistration(
        actorFor(user.id),
        sessionId,
        wrongOrigin,
        'Bad origin',
        Date.now()
      )
    )
    assert.instanceOf(originFailure, InvalidPasskeyException)

    await registerPasskey(service, user, authenticator, randomBytes(16).toString('hex'))

    const loginSession = randomBytes(16).toString('hex')
    const authOptions = await service.generateAuthenticationOptions(loginSession)
    const wrongRpAssertion = authenticator.getAssertion({
      challenge: authOptions.challenge,
      rpId: 'evil.example',
    })
    const authFailure = await captureRejection(() =>
      service.verifyAuthentication(loginSession, wrongRpAssertion)
    )
    assert.instanceOf(authFailure, InvalidPasskeyException)
  })

  test('Sign-count: a cloned non-zero counter is rejected, a synced zero counter keeps working', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Counter User',
      email: 'counter-user@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(PasskeyService)
    const authenticator = new FakeAuthenticator()
    await registerPasskey(service, user, authenticator, randomBytes(16).toString('hex'))

    async function signInWithCounter(counter: number) {
      const sessionId = randomBytes(16).toString('hex')
      const options = await service.generateAuthenticationOptions(sessionId)
      const assertion = authenticator.getAssertion({ challenge: options.challenge }, counter)
      return service.verifyAuthentication(sessionId, assertion)
    }

    await signInWithCounter(5)

    const cloned = await captureRejection(() => signInWithCounter(5))
    assert.instanceOf(cloned, InvalidPasskeyException)

    const older = await captureRejection(() => signInWithCounter(3))
    assert.instanceOf(older, InvalidPasskeyException)

    // K021-R7: a 0-reporting assertion can never move the stored counter
    // backward — the stored 5 survives (and the attempt is rejected).
    const zeroBackwards = await captureRejection(() => signInWithCounter(0))
    assert.instanceOf(zeroBackwards, InvalidPasskeyException)
    const passkeysRepo = await app.container.make(PasskeyRepository)
    const syncedRow = await passkeysRepo.findByCredentialId(authenticator.credentialId)
    assert.equal(Number(syncedRow!.signCount), 5)

    // Synced passkeys report 0 on every use and keep working: a separate
    // credential whose counter never leaves 0 authenticates repeatedly,
    // refreshing only last_used_at.
    const synced = new FakeAuthenticator()
    await registerPasskey(service, user, synced, randomBytes(16).toString('hex'), 'Synced phone')
    const syncedSession1 = randomBytes(16).toString('hex')
    const syncedOptions1 = await service.generateAuthenticationOptions(syncedSession1)
    await service.verifyAuthentication(
      syncedSession1,
      synced.getAssertion({ challenge: syncedOptions1.challenge }, 0)
    )
    const syncedAfter = await passkeysRepo.findByCredentialId(synced.credentialId)
    assert.equal(Number(syncedAfter!.signCount), 0)
    assert.isNotNull(syncedAfter!.lastUsedAt)
    const syncedSession2 = randomBytes(16).toString('hex')
    const syncedOptions2 = await service.generateAuthenticationOptions(syncedSession2)
    await service.verifyAuthentication(
      syncedSession2,
      synced.getAssertion({ challenge: syncedOptions2.challenge }, 0)
    )
  })

  test('ACC-09: a suspended account is rejected even with a valid assertion', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Suspended Passkey User',
      email: 'suspended-passkey@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(PasskeyService)
    const authenticator = new FakeAuthenticator()
    await registerPasskey(service, user, authenticator, randomBytes(16).toString('hex'))

    user.status = 'suspended'
    await user.save()

    const sessionId = randomBytes(16).toString('hex')
    const options = await service.generateAuthenticationOptions(sessionId)
    const assertion = authenticator.getAssertion({ challenge: options.challenge })
    const failure = await captureRejection(() => service.verifyAuthentication(sessionId, assertion))
    assert.instanceOf(failure, AccountSuspendedException)
  })

  test('IAM-12/IAM-14: re-authentication binds the credential to the actor and requires a fresh window; deletes are scoped, logged, and mailed', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const owner = await User.create({
      fullName: 'Owner',
      email: 'passkey-owner@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const other = await User.create({
      fullName: 'Other',
      email: 'passkey-other@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(PasskeyService)
    const reauth = await app.container.make(ReauthService)
    const authenticator = new FakeAuthenticator()
    const created = await registerPasskey(
      service,
      owner,
      authenticator,
      randomBytes(16).toString('hex')
    )
    const staleAt = Date.now() - REAUTH_WINDOW_MS - 1

    // Another user's passkey cannot re-authenticate this account.
    const foreignSession = randomBytes(16).toString('hex')
    const foreignOptions = await service.generateReauthOptions(actorFor(other.id), foreignSession)
    const foreignAssertion = authenticator.getAssertion({ challenge: foreignOptions.challenge })
    const foreign = await captureRejection(() =>
      service.verifyReauthAssertion(actorFor(other.id), foreignSession, foreignAssertion)
    )
    assert.instanceOf(foreign, InvalidPasskeyException)

    // Own passkey re-authenticates and returns the window timestamp.
    const ownSession = randomBytes(16).toString('hex')
    const ownOptions = await service.generateReauthOptions(actorFor(owner.id), ownSession)
    const timestamp = await service.verifyReauthAssertion(
      actorFor(owner.id),
      ownSession,
      authenticator.getAssertion({ challenge: ownOptions.challenge })
    )
    assert.isTrue(reauth.isFresh(timestamp))

    // Isolation: lists never cross users.
    assert.lengthOf(await service.listForUser(owner.id), 1)
    assert.lengthOf(await service.listForUser(other.id), 0)

    // Stale window: registration and deletion are refused before anything changes.
    const staleRegister = await captureRejection(() =>
      service.generateRegistrationOptions(
        actorFor(owner.id),
        randomBytes(16).toString('hex'),
        staleAt
      )
    )
    assert.instanceOf(staleRegister, ReauthRequiredException)

    const staleDelete = await captureRejection(() =>
      service.deletePasskey(actorFor(owner.id), created.id, staleAt)
    )
    assert.instanceOf(staleDelete, ReauthRequiredException)
    assert.lengthOf(await service.listForUser(owner.id), 1)

    // Deleting another user's passkey is a scoped 404.
    const foreignDelete = await captureRejection(() =>
      service.deletePasskey(actorFor(other.id), created.id, Date.now())
    )
    assert.instanceOf(foreignDelete, PasskeyNotFoundException)
    assert.equal((foreignDelete as { status?: number }).status, 404)

    // Own delete: gone, logged, alert queued.
    await service.deletePasskey(actorFor(owner.id), created.id, Date.now())
    assert.lengthOf(await service.listForUser(owner.id), 0)

    const removedLogs = await ActivityLog.query()
      .where('user_id', owner.id)
      .where('action', 'account.passkey_removed')
    assert.lengthOf(removedLogs, 1)

    const notices = await waitForQueuedMailJobs(owner.id, 'security_notice', 2)
    assert.lengthOf(notices, 2)
  })
})
