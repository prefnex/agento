import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import sodium from 'libsodium-wrappers'
import KeyProvider from '#contracts/key_provider'
import UserKey from '#models/user_key'
import UserSecret, { USER_SECRET_KINDS, type UserSecretKind } from '#models/user_secret'
import UserSecretRepository from '#repositories/secrets/user_secret_repository'
import ActivityService from '#services/activity/activity_service'
import ModelCatalogService from '#services/ai/model_catalog_service'
import type { Actor } from '#services/actor'
import InvalidSecretException from '#exceptions/secrets/invalid_secret_exception'
import SecretDecryptFailedException from '#exceptions/secrets/secret_decrypt_failed_exception'
import SecretNotFoundException from '#exceptions/secrets/secret_not_found_exception'
import SecretRefusedException from '#exceptions/secrets/secret_refused_exception'

/** XChaCha20-Poly1305 nonce size (ENC-12), same as K007 key wrapping. */
const SECRET_NONCE_BYTES = 24
const USER_KEY_BYTES = 32

/** Active-key material prepared outside the caller's transaction (see prepareConnectionTokenStore). */
export interface PreparedConnectionTokenStore {
  keyRow: UserKey
  rawKey: Uint8Array
}

export interface CreateUserSecretInput {
  label: string
  kind: UserSecretKind
  allowedHost: string
  value: string
  aiProviderId?: string | null
  connectionId?: string | null
  expiresAt?: Date | null
}

/**
 * Normalizes a host bound (SCR-04): accepts a bare hostname
 * (`api.openai.com`), a host with port (`api.openai.com:443`) or a full
 * URL (`https://api.openai.com/v1/...`) and returns the bare lowercase
 * hostname. Comparison is exact string equality after normalization —
 * no wildcards, no subdomain matching — because a secret may go to its
 * own service only, never to a sibling. Returns null for anything that
 * is not a plain DNS host.
 */
export function normalizeSecretHost(input: string): string | null {
  const trimmed = input.trim().toLowerCase()
  if (!trimmed) {
    return null
  }

  let host = trimmed
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname
    } catch {
      return null
    }
  } else {
    // Bare host[:port][/path]: only the host[:port] segment is the host.
    // The port segment, when present, must be a real port number — a
    // non-numeric segment (`host:anything`, `host:443@evil`) means the
    // input was never a bare host, so it is rejected outright rather
    // than silently truncated to something the user did not type
    // (K041-R4).
    host = host.split(/[/?#]/)[0]
    if (host.startsWith('[')) {
      return null
    }
    const segments = host.split(':')
    if (segments.length > 2) {
      return null
    }
    if (segments.length === 2) {
      if (!/^\d+$/.test(segments[1])) {
        return null
      }
      const port = Number(segments[1])
      if (port < 1 || port > 65535) {
        return null
      }
      host = segments[0]
    }
  }

  host = host.replace(/\.$/, '')
  if (!host || host.length > 253) {
    return null
  }
  const labels = host.split('.')
  for (const label of labels) {
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      return null
    }
  }
  return host
}

/**
 * The user secrets store (P009, T601): credentials entered only from
 * the secure settings page, encrypted under the owning user's key
 * (ENC-30, SCR-01), bound to the single host they may be sent to
 * (SCR-04), and readable only through `resolveForTool` /
 * `resolveByokForProvider` inside tool execution — the model never
 * sees a value (SCR-02/03). Metadata (label/kind/host/timestamps) is
 * listable; ciphertext never leaves through a transformer (SCR-05).
 *
 * Key layering reuses K007 exactly: the per-user key is generated once,
 * wrapped by the master-key `KeyProvider`, and stored in `user_keys`;
 * secret payloads use the same libsodium XChaCha20-Poly1305 AEAD
 * (ENC-12/13) under that user key, keyed per row by `user_key_id` so a
 * retired version still decrypts its rows until rotation.
 */
@inject()
export default class UserSecretService {
  constructor(
    private secrets: UserSecretRepository,
    private keyProvider: KeyProvider,
    private activity: ActivityService,
    private catalog: ModelCatalogService
  ) {}

  /** Owner secret count, values never read (K046 everything preview). */
  async countSecretsForUser(userId: string): Promise<number> {
    return this.secrets.countForUser(userId)
  }

  /**
   * Tx-joining wipe of every secret value of the owner (K046
   * everything scope): rows are deleted outright, so the ciphertext
   * can never be decrypted again. No per-secret activity here — the
   * erasure writes its single content-free line itself.
   */
  async deleteAllSecretsInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.secrets.deleteAllForUser(userId, trx)
  }

  /**
   * Resolves the active-key material for a connection-token store
   * in its OWN transaction (K041-R1 mint path). Callers that already
   * hold a transaction MUST call this BEFORE opening theirs and pass
   * the result to `storeConnectionTokensInTransaction` — minting a
   * nested transaction on a second pool connection can starve the
   * outer one. The secret itself never leaves this service.
   */
  async prepareConnectionTokenStore(userId: string): Promise<PreparedConnectionTokenStore> {
    return this.activeUserKeyMaterial(userId)
  }

  /**
   * Tx-joining OAuth token store for one connection (K062, CN-05):
   * replaces whatever access/refresh rows the connection held inside
   * the CALLER's transaction (connect / upgrade / refresh-on-use),
   * encrypted under the owner's active key exactly like `create`.
   * The caller owns the connection row and its activity entry; this
   * doorway writes no activity of its own. Active-key material is
   * resolved first (its own mint transaction, K041-R1) and the
   * encrypt-under-lock recheck still runs inside `trx` (K048-R8).
   */
  async storeConnectionTokensInTransaction(
    userId: string,
    connectionId: string,
    input: {
      label: string
      allowedHost: string
      accessToken: string
      refreshToken?: string | null
      accessExpiresAt?: Date | null
    },
    trx: TransactionClientContract,
    prepared?: PreparedConnectionTokenStore
  ): Promise<void> {
    const allowedHost = normalizeSecretHost(input.allowedHost)
    if (!allowedHost) {
      throw new InvalidSecretException('Allowed host must be a valid host name.')
    }
    const accessToken = input.accessToken.trim()
    if (!accessToken) {
      throw new InvalidSecretException('Access token is required.')
    }
    // Callers inside an open transaction MUST pass `prepared`
    // (resolved BEFORE their transaction opened): minting inside
    // would take a second pool connection the outer transaction can
    // starve (K062 deadlock). The encrypt-under-lock recheck below
    // still runs inside `trx`.
    const resolved = prepared ?? (await this.activeUserKeyMaterial(userId))
    await this.secrets.deleteByConnection(userId, connectionId, trx)
    const rows: Array<{
      kind: UserSecretKind
      label: string
      value: string
      expiresAt: Date | null
    }> = [
      {
        kind: 'oauth_access',
        label: `${input.label} access token`,
        value: accessToken,
        expiresAt: input.accessExpiresAt ?? null,
      },
    ]
    const refreshToken = input.refreshToken?.trim()
    if (refreshToken) {
      rows.push({
        kind: 'oauth_refresh',
        label: `${input.label} refresh token`,
        value: refreshToken,
        expiresAt: null,
      })
    }
    for (const row of rows) {
      const { keyRow, ciphertext, nonce } = await this.encryptUnderCurrentActive(
        trx,
        userId,
        resolved,
        row.value
      )
      await this.secrets.createSecret(
        {
          userId,
          userKeyId: keyRow.id,
          kind: row.kind,
          label: row.label,
          allowedHost,
          ciphertext,
          nonce,
          connectionId,
          aiProviderId: null,
          expiresAt: row.expiresAt,
        },
        trx
      )
    }
  }

  /**
   * The connection-token read path (K062, SCR-03): decrypts the
   * newest token of one kind bound to one connection for the
   * connector's own host and returns value + expiry to the immediate
   * caller. Expiry is REPORTED, not refused — refresh-on-use decides
   * what an expired access token means; a host mismatch still throws
   * the typed refusal. Null when the connection has no such token.
   */
  async resolveConnectionToken(
    userId: string,
    connectionId: string,
    kind: 'oauth_access' | 'oauth_refresh',
    targetHost: string
  ): Promise<{ value: string; expiresAt: DateTime | null } | null> {
    const secret = await this.secrets.findByConnectionKind(userId, connectionId, kind)
    if (!secret) {
      return null
    }
    const normalized = normalizeSecretHost(targetHost)
    if (!normalized || normalized !== secret.allowedHost) {
      throw new SecretRefusedException('host_mismatch')
    }
    return { value: await this.decryptSecret(secret), expiresAt: secret.expiresAt }
  }

  /** Tx-joining wipe of one connection's tokens (K062 disconnect cascade). */
  async deleteConnectionSecretsInTransaction(
    userId: string,
    connectionId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.secrets.deleteByConnection(userId, connectionId, trx)
  }

  /** Metadata-only list for the owner (never values or ciphertext). */
  async listMetadata(actor: Actor): Promise<UserSecret[]> {
    return this.secrets.listForUser(actor.userId)
  }

  /** The form sends the end date as ISO text. */
  async createFromForm(
    actor: Actor,
    { expiresAt, ...input }: Omit<CreateUserSecretInput, 'expiresAt'> & { expiresAt?: string }
  ): Promise<UserSecret> {
    const parsed = expiresAt ? DateTime.fromISO(expiresAt) : null
    if (parsed && !parsed.isValid) {
      throw new InvalidSecretException('Secret expiry must be a date.')
    }
    return this.create(actor, { ...input, expiresAt: parsed?.toJSDate() ?? null })
  }

  async create(actor: Actor, input: CreateUserSecretInput): Promise<UserSecret> {
    if (!USER_SECRET_KINDS.includes(input.kind)) {
      throw new InvalidSecretException('Secret kind is not supported.')
    }
    const label = input.label.trim()
    if (!label) {
      throw new InvalidSecretException('Secret label is required.')
    }
    const allowedHost = normalizeSecretHost(input.allowedHost)
    if (!allowedHost) {
      throw new InvalidSecretException('Allowed host must be a valid host name.')
    }
    const value = input.value.trim()
    if (!value) {
      throw new InvalidSecretException('Secret value is required.')
    }
    const aiProviderId = input.aiProviderId ?? null
    // K041-Q2: the provider binding exists only for BYOK secrets, and
    // it must name a real catalog provider — a bogus id is a 422 here,
    // never a downstream FK failure.
    if (input.kind === 'byok') {
      if (!aiProviderId) {
        throw new InvalidSecretException('A BYOK secret needs an AI provider.')
      }
      if (!(await this.catalog.providerExists(aiProviderId))) {
        throw new InvalidSecretException('AI provider not found.')
      }
    } else if (aiProviderId) {
      throw new InvalidSecretException('Only BYOK secrets are bound to an AI provider.')
    }

    // K041-R1: minting happens in its OWN transaction (advisory-lock
    // serialized) BEFORE the secret transaction opens, so a mint race
    // can never abort the secret write with it.
    const resolved = await this.activeUserKeyMaterial(actor.userId)

    return db.transaction(async (trx) => {
      // K048-R8: re-take the lifecycle lock inside this transaction
      // and re-encrypt under whichever key is active under it — a
      // rotation swap cannot interleave between the recheck and the
      // insert, so the row can never strand on a just-retired key.
      const { keyRow, ciphertext, nonce } = await this.encryptUnderCurrentActive(
        trx,
        actor.userId,
        resolved,
        value
      )
      const secret = await this.secrets.createSecret(
        {
          userId: actor.userId,
          userKeyId: keyRow.id,
          kind: input.kind,
          label,
          allowedHost,
          ciphertext,
          nonce,
          connectionId: input.connectionId ?? null,
          aiProviderId,
          expiresAt: input.expiresAt ?? null,
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'secret.created',
          decisionSource: 'user',
          result: 'success',
          params: { secretId: secret.id, kind: input.kind, allowedHost },
        },
        trx
      )
      return secret
    })
  }

  /**
   * Replaces the value (the settings edit form's "rotate" path):
   * re-encrypts under the user's ACTIVE key, stamps `rotated_at`, and
   * keeps the same row/label/host binding. An empty value is refused
   * here — the UI treats an empty edit field as "keep unchanged" and
   * never calls this.
   */
  async rotateValue(actor: Actor, secretId: string, newValue: string): Promise<UserSecret> {
    const value = newValue.trim()
    if (!value) {
      throw new InvalidSecretException('Secret value is required.')
    }

    // K041-R1: active-key material is resolved before the transaction
    // opens (mint races live in their own transaction, never here).
    const resolved = await this.activeUserKeyMaterial(actor.userId)

    return db.transaction(async (trx) => {
      // K048-R8: same lifecycle-lock recheck as create().
      const { keyRow, ciphertext, nonce } = await this.encryptUnderCurrentActive(
        trx,
        actor.userId,
        resolved,
        value
      )
      const secret = await this.findOwnedOrFail(actor.userId, secretId, trx)
      secret.merge({
        userKeyId: keyRow.id,
        ciphertext,
        nonce,
        rotatedAt: DateTime.now(),
      })
      await secret.save()
      await this.activity.append(
        actor,
        {
          action: 'secret.rotated',
          decisionSource: 'user',
          result: 'success',
          params: { secretId: secret.id, kind: secret.kind, allowedHost: secret.allowedHost },
        },
        trx
      )
      return secret
    })
  }

  async delete(actor: Actor, secretId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const secret = await this.findOwnedOrFail(actor.userId, secretId, trx)
      await this.secrets.deleteSecret(secret, trx)
      await this.activity.append(
        actor,
        {
          action: 'secret.deleted',
          decisionSource: 'user',
          result: 'success',
          params: { secretId: secret.id, kind: secret.kind, allowedHost: secret.allowedHost },
        },
        trx
      )
    })
  }

  /**
   * The ONLY read path for a secret value (SCR-03): decrypts in memory
   * for the target host and returns the plaintext to the immediate
   * caller. The caller must never log or store the returned value —
   * the log scrubber and step redactor are backstops, not a license.
   * Refuses (typed `SecretRefusedException`) on host mismatch or
   * expiry; a foreign/unknown id is the existence-hiding 404.
   */
  async resolveForTool(userId: string, secretId: string, targetHost: string): Promise<string> {
    const secret = await this.findOwnedOrFail(userId, secretId)
    this.assertUsable(secret, targetHost)
    return this.decryptSecret(secret)
  }

  /**
   * BYOK resolution for the AI gateway (K037 seam, AI-05): finds the
   * user's `byok` secret bound to this provider and returns its value
   * only when the provider's own API host equals the secret's allowed
   * host and the secret is unexpired. Any mismatch reads as "no BYOK
   * secret" so the gateway falls back to the instance provider key —
   * a wrong-host BYOK secret is ignored, never sent anywhere.
   */
  async resolveByokForProvider(
    userId: string,
    providerId: string,
    providerHost: string
  ): Promise<string | null> {
    const secret = await this.secrets.findByokForProvider(userId, providerId)
    if (!secret) {
      return null
    }
    try {
      this.assertUsable(secret, providerHost)
    } catch (error) {
      if (error instanceof SecretRefusedException) {
        // K041-Q4: one keyed warn per refusal — ids and reason only,
        // never the value, host, or error payload (SCR-05).
        logger
          .use('app')
          .warn(
            { providerId, secretId: secret.id, reason: error.reason },
            'BYOK secret refused for provider; instance key applies'
          )
        return null
      }
      throw error
    }
    return this.decryptSecret(secret)
  }

  private assertUsable(secret: UserSecret, targetHost: string): void {
    if (secret.expiresAt && secret.expiresAt.toJSDate().getTime() <= Date.now()) {
      throw new SecretRefusedException('expired')
    }
    const normalized = normalizeSecretHost(targetHost)
    if (!normalized || normalized !== secret.allowedHost) {
      throw new SecretRefusedException('host_mismatch')
    }
  }

  private async decryptSecret(secret: UserSecret): Promise<string> {
    const keyRow = await this.secrets.findUserKeyById(secret.userId, secret.userKeyId)
    if (!keyRow) {
      throw new SecretDecryptFailedException()
    }
    let rawKey: Uint8Array
    try {
      rawKey = await this.keyProvider.unwrapKey({
        provider: keyRow.keyProvider,
        nonce: new Uint8Array(keyRow.nonce),
        ciphertext: new Uint8Array(keyRow.wrappedKey),
      })
    } catch {
      throw new SecretDecryptFailedException()
    }
    return decryptSecretValue(rawKey, secret.ciphertext, secret.nonce)
  }

  private async findOwnedOrFail(
    userId: string,
    secretId: string,
    trx?: TransactionClientContract
  ): Promise<UserSecret> {
    const secret = await this.secrets.findForUser(userId, secretId, trx)
    if (!secret) {
      throw new SecretNotFoundException()
    }
    return secret
  }

  /**
   * Encrypts `value` under the key that is active UNDER the lifecycle
   * advisory lock (K048-R8), held to the end of the caller's
   * transaction. The lock is the same `user_key:` advisory lock the
   * vault rotation swap takes (reused via this module's repository
   * helper `lockUserKeyMint`), so the swap — which recounts rows
   * under the lock before retiring the old version — either commits
   * strictly before this transaction (and the recheck sees the new
   * active key) or strictly after it (and the recount sees this row
   * still on the old key, aborting the swap for the job retry to
   * drain it). Either way no secret can strand on a retired key.
   */
  private async encryptUnderCurrentActive(
    trx: TransactionClientContract,
    userId: string,
    resolved: { keyRow: UserKey; rawKey: Uint8Array },
    value: string
  ): Promise<{ keyRow: UserKey; ciphertext: Buffer; nonce: Buffer }> {
    await this.secrets.lockUserKeyMint(userId, trx)
    const current = await this.secrets.findActiveUserKey(userId, trx)
    if (!current || current.id === resolved.keyRow.id) {
      const { ciphertext, nonce } = await encryptSecretValue(resolved.rawKey, value)
      return { keyRow: current ?? resolved.keyRow, ciphertext, nonce }
    }
    const rawKey = await this.keyProvider.unwrapKey({
      provider: current.keyProvider,
      nonce: new Uint8Array(current.nonce),
      ciphertext: new Uint8Array(current.wrappedKey),
    })
    const { ciphertext, nonce } = await encryptSecretValue(rawKey, value)
    return { keyRow: current, ciphertext, nonce }
  }

  /**
   * The user's active key material, minting version 1 on first use:
   * random 32 bytes wrapped by the K007 master-key provider and stored
   * in `user_keys` (ENC-10).
   *
   * K041-R1: this runs in its OWN transaction, serialized per user by
   * an advisory lock taken before the active-key read — so a
   * concurrent first-use mint waits, then reads the winner's row,
   * instead of racing the one-active partial unique index. The
   * previous in-transaction catch-and-re-read was dead code: after a
   * 23505 the enclosing transaction is aborted (25P02) and cannot
   * re-read. Callers resolve material BEFORE opening their secret
   * transaction, so minting can never abort a secret write.
   */
  private async activeUserKeyMaterial(
    userId: string
  ): Promise<{ keyRow: UserKey; rawKey: Uint8Array }> {
    return db.transaction(async (trx) => {
      await this.secrets.lockUserKeyMint(userId, trx)
      const existing = await this.secrets.findActiveUserKey(userId, trx)
      if (existing) {
        const rawKey = await this.keyProvider.unwrapKey({
          provider: existing.keyProvider,
          nonce: new Uint8Array(existing.nonce),
          ciphertext: new Uint8Array(existing.wrappedKey),
        })
        return { keyRow: existing, rawKey }
      }

      const rawKey = new Uint8Array(randomBytes(USER_KEY_BYTES))
      const wrapped = await this.keyProvider.wrapKey(rawKey)
      const version = (await this.secrets.maxUserKeyVersion(userId, trx)) + 1
      const keyRow = await this.secrets.createUserKey(
        {
          userId,
          version,
          wrappedKey: Buffer.from(wrapped.ciphertext),
          nonce: Buffer.from(wrapped.nonce),
          keyProvider: wrapped.provider,
          masterKeyRef: wrapped.provider,
        },
        trx
      )
      return { keyRow, rawKey }
    })
  }
}

async function encryptSecretValue(
  rawKey: Uint8Array,
  value: string
): Promise<{ ciphertext: Buffer; nonce: Buffer }> {
  await sodium.ready
  const nonce = sodium.randombytes_buf(SECRET_NONCE_BYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    new TextEncoder().encode(value),
    null,
    null,
    nonce,
    rawKey
  )
  return { ciphertext: Buffer.from(ciphertext), nonce: Buffer.from(nonce) }
}

async function decryptSecretValue(
  rawKey: Uint8Array,
  ciphertext: Buffer,
  nonce: Buffer
): Promise<string> {
  await sodium.ready
  try {
    if (nonce.length !== SECRET_NONCE_BYTES) {
      throw new Error('invalid nonce length')
    }
    const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      new Uint8Array(ciphertext),
      null,
      new Uint8Array(nonce),
      rawKey
    )
    return new TextDecoder().decode(plaintext)
  } catch {
    throw new SecretDecryptFailedException()
  }
}
