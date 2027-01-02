import type { Actor } from '#services/actor'

/**
 * Stable extension-point contract (EXT-19, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * The general single-host operations the standalone instance offers
 * itself: basic account administration (list/add/suspend/restore,
 * with no seat limit), choosing the one primary managed storage
 * backend, and reading local system health. The core default
 * (`StandaloneInstanceAdministration`) implements these against the
 * core services; a replacement keeps the same standalone behaviour
 * for these operations (EXT-19). Secrets never cross this contract:
 * backend connection configs stay write-only behind the vault
 * services (FS-12).
 */
export interface InstanceAccount {
  id: string
  fullName: string | null
  email: string
  role: string
  status: string
  createdAt: string
}

export interface AddInstanceAccount {
  fullName: string | null
  email: string
  password: string
  locale: 'ar' | 'en'
  timezone: string
}

export interface LocalHealthCheck {
  key: string
  labelKey: string
  status: 'ok' | 'missing' | 'misconfigured' | 'unknown'
  detailKey?: string
  detailParams?: Record<string, string | number>
  actionRoute?: string
}

export default abstract class InstanceAdministration {
  abstract listAccounts(actor: Actor): Promise<InstanceAccount[]>
  abstract addAccount(actor: Actor, input: AddInstanceAccount): Promise<InstanceAccount>
  abstract setAccountSuspended(
    actor: Actor,
    targetId: string,
    suspended: boolean
  ): Promise<InstanceAccount>
  /** The explicitly chosen primary managed backend, or null when none is chosen. */
  abstract primaryStorageBackendId(): Promise<string | null>
  abstract setPrimaryStorageBackend(actor: Actor, backendId: string): Promise<void>
  abstract systemHealth(): Promise<LocalHealthCheck[]>
}
