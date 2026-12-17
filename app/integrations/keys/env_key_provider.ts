import KeyProvider from '#contracts/key_provider'
import type { WrappedKey } from '#contracts/key_provider'
import {
  decodeMasterKey,
  unwrapKeyWithMasterKey,
  wrapKeyWithMasterKey,
} from '#integrations/keys/key_wrapping'

/**
 * Takes the master key from the base64 `MASTER_KEY` environment variable
 * (ENC-02). Construction refuses, naming `MASTER_KEY` and never its value,
 * when the variable is missing or does not decode to exactly 32 bytes.
 */
export default class EnvKeyProvider extends KeyProvider {
  readonly name = 'env'

  private readonly masterKey: Uint8Array

  constructor(masterKey: string | undefined) {
    super()
    this.masterKey = decodeMasterKey(masterKey, 'MASTER_KEY')
  }

  wrapKey(key: Uint8Array): Promise<WrappedKey> {
    return wrapKeyWithMasterKey(this.masterKey, this.name, key)
  }

  unwrapKey(wrapped: WrappedKey): Promise<Uint8Array> {
    return unwrapKeyWithMasterKey(this.masterKey, wrapped)
  }
}
