import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto'
import type Passkey from '#models/passkey'
import type User from '#models/user'
import type PasskeyService from '#services/account/passkey_service'
import env from '#start/env'

export function rpId(): string {
  return new URL(env.get('APP_URL')).hostname
}

export function origin(): string {
  return new URL(env.get('APP_URL')).origin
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
export class FakeAuthenticator {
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

/** Registers a passkey without the HTTP routes. */
export async function registerViaService(
  service: PasskeyService,
  user: User,
  authenticator: FakeAuthenticator
): Promise<Passkey> {
  const sessionId = randomBytes(16).toString('hex')
  const options = await service.generateRegistrationOptions(
    { userId: user.id, via: 'dashboard' },
    sessionId,
    Date.now()
  )
  const response = authenticator.createCredential({ challenge: options.challenge })
  return service.verifyRegistration(
    { userId: user.id, via: 'dashboard' },
    sessionId,
    response,
    'Service key',
    Date.now()
  )
}
