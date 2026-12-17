import { sep } from 'node:path'
import sodium from 'libsodium-wrappers'
import type { WrappedKey } from '#contracts/key_provider'
import KeyUnwrapFailedException from '#exceptions/key_unwrap_failed_exception'

export const MASTER_KEY_BYTES = 32
export const NONCE_BYTES = 24

/**
 * Shared XChaCha20-Poly1305 wrap/unwrap for every key provider (ENC-12/13).
 *
 * Master key format, wherever it lives (file or environment): base64 text
 * encoding exactly 32 raw bytes. `master-key:generate` writes the URL-safe
 * no-padding variant; decoding accepts any base64 variant (standard or
 * URL-safe, padded or not) so operators can paste a key produced by another
 * tool. Decoding uses Node's Buffer so a provider can validate its key
 * synchronously in its constructor, before libsodium has finished loading.
 */
export function decodeMasterKey(encoded: string | undefined, settingName: string): Uint8Array {
  if (!encoded?.trim()) {
    throw new Error(
      `${settingName} is not set: a 32-byte master key is required (see .env.example)`
    )
  }

  const text = encoded.trim()
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const decoded = /^[A-Za-z0-9+/]*={0,2}$/.test(normalized)
    ? Buffer.from(padded, 'base64')
    : Buffer.alloc(0)

  // Re-encoding rejects inputs Buffer would silently tolerate (characters it
  // ignores, or padding in the wrong place); the value itself is never named.
  const canonical = decoded.toString('base64').replace(/=+$/, '')
  if (decoded.length !== MASTER_KEY_BYTES || canonical !== normalized.replace(/=+$/, '')) {
    throw new Error(
      `${settingName} must hold a base64-encoded master key of exactly ${MASTER_KEY_BYTES} bytes`
    )
  }

  return new Uint8Array(decoded)
}

export async function wrapKeyWithMasterKey(
  masterKey: Uint8Array,
  provider: string,
  key: Uint8Array
): Promise<WrappedKey> {
  await sodium.ready
  const nonce = sodium.randombytes_buf(NONCE_BYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    key,
    null,
    null,
    nonce,
    masterKey
  )

  return {
    provider,
    nonce: new Uint8Array(nonce),
    ciphertext: new Uint8Array(ciphertext),
  }
}

export async function unwrapKeyWithMasterKey(
  masterKey: Uint8Array,
  wrapped: WrappedKey
): Promise<Uint8Array> {
  await sodium.ready
  try {
    if (wrapped.nonce.length !== NONCE_BYTES) {
      throw new Error('invalid nonce length')
    }
    const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      wrapped.ciphertext,
      null,
      wrapped.nonce,
      masterKey
    )
    return new Uint8Array(plaintext)
  } catch {
    throw new KeyUnwrapFailedException()
  }
}

/**
 * Whether `candidate` (already resolved to a real path) sits inside
 * `directory` (also a real path). Comparison is case-insensitive on Windows,
 * where paths are.
 */
export function isPathInsideDirectory(candidate: string, directory: string): boolean {
  const normalize = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const dir = normalize(directory).replace(/[\\/]+$/, '')
  const target = normalize(candidate)
  return target === dir || target.startsWith(`${dir}${sep}`)
}
