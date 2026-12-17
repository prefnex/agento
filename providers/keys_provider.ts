import { fileURLToPath } from 'node:url'
import type { ApplicationService } from '@adonisjs/core/types'
import KeyProvider from '#contracts/key_provider'
import keysConfig from '#config/keys'
import EnvKeyProvider from '#integrations/keys/env_key_provider'
import FileKeyProvider from '#integrations/keys/file_key_provider'

/**
 * Binds the `KeyProvider` contract (ENC-04, ARC-21) as a singleton to the
 * implementation chosen by `KEY_PROVIDER` (ENC-02).
 *
 * The app refuses to start on a missing or invalid master key (OPS-05): the
 * `boot` lifecycle hook resolves the singleton eagerly, so a missing
 * `MASTER_KEY_PATH`/`MASTER_KEY`, a wrong-length key, or a key file inside
 * the app folder fails the boot instead of surfacing at first use.
 */
export default class KeysProvider {
  private fileKeyLogger: { warn(message: string): void } | undefined

  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(KeyProvider, () => {
      if (keysConfig.provider === 'env') {
        return new EnvKeyProvider(keysConfig.masterKey)
      }
      return new FileKeyProvider(keysConfig.masterKeyPath, {
        appRoot: fileURLToPath(this.app.appRoot),
        logger: this.fileKeyLogger,
      })
    })
  }

  async boot(): Promise<void> {
    // Resolve the logger from the container first: the imported logger
    // service is only bound after the app has booted, which is too late for
    // the Windows permissions warning emitted during this boot-time check.
    const logger = await this.app.container.make('logger')
    this.fileKeyLogger = logger.use('app')
    await this.app.container.make(KeyProvider)
  }
}
