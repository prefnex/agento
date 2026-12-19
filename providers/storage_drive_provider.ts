import type { ApplicationService } from '@adonisjs/core/types'
import GoogleDriveBackendFactory from '#contracts/google_drive_backend_factory'
import { GoogleDriveBackendFactoryImpl } from '#integrations/storage/google_drive_backend'
import StorageBackendRepository from '#repositories/vault/storage_backend_repository'
import UserSecretService from '#services/secrets/user_secret_service'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'

/**
 * Binds the Drive factory contract (K050, ARC-21) to the Google
 * Drive adapter implementation, and `StorageBackendResolver` as a
 * singleton (its per-backend/per-location caches are designed to
 * be shared; the Drive fetch test seam lives on the instance).
 * Services resolve locations through the resolver, which takes the
 * factory contract — the integration itself is never imported by
 * a service.
 */
export default class StorageDriveProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(
      GoogleDriveBackendFactory,
      () => new GoogleDriveBackendFactoryImpl()
    )
    this.app.container.singleton(StorageBackendResolver, async (app) => {
      return new StorageBackendResolver(
        await app.make(StorageBackendRepository),
        await app.make(GoogleDriveBackendFactory),
        await app.make(UserSecretService)
      )
    })
  }
}
