/**
 * A user key after the master key has wrapped it (ENC-01, ENC-04).
 *
 * `provider` names the provider that wrapped the key, so a later provider
 * switch can tell which provider produced a wrapped key. The nonce and
 * ciphertext are raw bytes; they are safe to store next to the user key they
 * protect, unlike the master key itself.
 */
export interface WrappedKey {
  provider: string
  nonce: Uint8Array
  ciphertext: Uint8Array
}

/**
 * The encryption root contract (ENC-02, ENC-04, ARC-10, ARC-21).
 *
 * Implementations obtain a master key from where the install chose at setup
 * time (`file` and `env` today; KMS and Vault later) and use it only to wrap
 * and unwrap user keys. The core talks to this contract from the container
 * and never knows which implementation it runs on.
 *
 * This abstract class is the container token: providers bind it to the
 * configured implementation as a singleton.
 */
export default abstract class KeyProvider {
  abstract readonly name: string

  abstract wrapKey(key: Uint8Array): Promise<WrappedKey>

  abstract unwrapKey(wrapped: WrappedKey): Promise<Uint8Array>
}
