import InstanceAdministration, {
  type AddInstanceAccount,
  type InstanceAccount,
  type LocalHealthCheck,
} from '#contracts/extensions/instance_administration'
import type InstanceAccountsService from '#services/account/instance_accounts_service'
import type { Actor } from '#services/actor'
import type StorageBackendsService from '#services/vault/storage_backends_service'
import type SystemHealthService from '#services/system/system_health_service'

/**
 * Default `InstanceAdministration` implementation (EXT-19, K183):
 * the standalone single-host behaviour — core account service,
 * core storage-backend registry, core health checks. A package may
 * replace the binding, but these operations keep their standalone
 * semantics (re-auth is enforced by the admin controllers, IAM-14).
 */
export default class StandaloneInstanceAdministration extends InstanceAdministration {
  constructor(
    private accounts: InstanceAccountsService,
    private backends: StorageBackendsService,
    private health: SystemHealthService
  ) {
    super()
  }

  async listAccounts(_actor: Actor): Promise<InstanceAccount[]> {
    return this.accounts.listAccounts()
  }

  async addAccount(actor: Actor, input: AddInstanceAccount): Promise<InstanceAccount> {
    return this.accounts.addAccount(actor, input)
  }

  async setAccountSuspended(
    actor: Actor,
    targetId: string,
    suspended: boolean
  ): Promise<InstanceAccount> {
    return this.accounts.setSuspended(actor, targetId, suspended)
  }

  async primaryStorageBackendId(): Promise<string | null> {
    return this.backends.getPrimaryBackendId()
  }

  async setPrimaryStorageBackend(actor: Actor, backendId: string): Promise<void> {
    await this.backends.setPrimaryBackend(actor, backendId)
  }

  async systemHealth(): Promise<LocalHealthCheck[]> {
    return this.health.runChecks()
  }
}
