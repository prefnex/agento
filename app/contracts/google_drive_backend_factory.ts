import type {
  DriveFetch,
  StorageBackendWithQuota,
  StorageTokenSource,
} from '#contracts/storage_backend'

/**
 * Construction seam for the Google Drive adapter (K050, FS-03,
 * ARC-21): services take this contract from the container and never
 * import the implementation under `app/integrations/storage/`.
 * This abstract class is the container token; the provider binds it.
 */
export default abstract class GoogleDriveBackendFactory {
  abstract create(options: {
    tokenSource: StorageTokenSource
    fetchFn?: DriveFetch
  }): StorageBackendWithQuota
}
