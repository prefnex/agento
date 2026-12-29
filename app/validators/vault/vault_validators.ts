import vine from '@vinejs/vine'
import { STORAGE_BACKEND_KINDS, STORAGE_BACKEND_STATUSES } from '#models/storage_backend'
import { VAULT_MEDIA_KINDS } from '#models/vault_file'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Folder selection (K049-R5): a uuid or the literal 'root'; anything
 * else normalizes to 'root' at the validator level so a malformed
 * query can never 500 — the repository guard stays as backstop.
 */
const folderIdOrRoot = vine
  .string()
  .trim()
  .maxLength(80)
  .transform((value) => (UUID_PATTERN.test(value) || value === 'root' ? value : 'root'))

/** Vault dashboard filters (K049, screens §3.9). */
export const vaultIndexQueryValidator = vine.create({
  folderId: folderIdOrRoot.optional(),
  type: vine.enum([...VAULT_MEDIA_KINDS, 'generated']).optional(),
  q: vine.string().trim().maxLength(200).optional(),
  view: vine.enum(['files', 'trash']).optional(),
  downloadAll: vine.string().trim().maxLength(200).optional(),
})

export const vaultUploadValidator = vine.create({
  folderId: vine.string().uuid().optional(),
})

/** ENC-42 deep-search toggle (K051): checkbox semantics, absent = off. */
export const updateDeepSearchValidator = vine.create({
  enabled: vine
    .enum(['true', 'false', 'on', 'off', '1', '0'])
    .optional()
    .transform((value) =>
      value === undefined ? false : value === 'true' || value === 'on' || value === '1'
    ),
})

export const appDeepSearchValidator = vine.create({
  enabled: vine.boolean({ strict: true }),
})

export const createVaultFolderValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120),
  parentId: vine.string().uuid().nullable().optional(),
})

export const renameVaultFolderValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120),
})

export const moveVaultFolderValidator = vine.create({
  parentId: vine.string().uuid().nullable(),
})

export const renameVaultFileValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(255),
})

export const moveVaultFileValidator = vine.create({
  folderId: vine.string().uuid().nullable(),
})

/** K050: create a Drive location from an existing oauth secret pair. */
export const createStorageLocationValidator = vine.create({
  accessSecretId: vine.string().uuid(),
  refreshSecretId: vine.string().uuid(),
})

/** K050: disconnect choices (VLT-16). */
export const disconnectStorageLocationValidator = vine.create({
  mode: vine.enum(['move', 'abandon']),
})

/** K050: move one file to another location (target picker in the sheet). */
export const transferVaultFileValidator = vine.create({
  locationId: vine.string().uuid(),
})

/** VLT-05: a support-open always carries its reason. */
export const supportOpenValidator = vine.create({
  userId: vine.string().uuid(),
  fileId: vine.string().uuid(),
  reason: vine.string().trim().minLength(1).maxLength(200),
})

const localConfigValidator = vine.object({
  location: vine.string().trim().maxLength(500).optional(),
})

const s3ConfigValidator = vine.object({
  region: vine.string().trim().minLength(1).maxLength(100),
  bucket: vine.string().trim().minLength(1).maxLength(200),
  accessKeyId: vine.string().trim().minLength(1).maxLength(200),
  secretAccessKey: vine.string().trim().minLength(1).maxLength(500),
  endpoint: vine.string().trim().maxLength(500).optional(),
  forcePathStyle: vine.boolean().optional(),
})

/** HTML checkbox value (K049-R2/R4): 'true'/'on' when ticked, absent otherwise. */
const formBoolean = vine
  .enum(['true', 'false', 'on', 'off', '1', '0'])
  .optional()
  .transform((value) =>
    value === undefined ? undefined : value === 'true' || value === 'on' || value === '1'
  )

/** Admin backend create (K049, FS-08): config shape follows kind. */
export const createStorageBackendValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120),
  kind: vine.enum(STORAGE_BACKEND_KINDS),
  status: vine.enum(STORAGE_BACKEND_STATUSES).optional(),
  weight: vine.number().withoutDecimals().min(1).max(1000).optional(),
  capacityBytes: vine.number().withoutDecimals().min(0).nullable().optional(),
  location: vine.string().trim().maxLength(500).optional(),
  region: vine.string().trim().maxLength(100).optional(),
  bucket: vine.string().trim().maxLength(200).optional(),
  endpoint: vine.string().trim().maxLength(500).optional(),
  accessKeyId: vine.string().trim().maxLength(200).optional(),
  secretAccessKey: vine.string().trim().maxLength(500).optional(),
  forcePathStyle: formBoolean,
  supportsACL: formBoolean,
})

/** Admin backend update: config fields blank/absent keep the stored secrets. */
export const updateStorageBackendValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(120).optional(),
  status: vine.enum(STORAGE_BACKEND_STATUSES).optional(),
  weight: vine.number().withoutDecimals().min(1).max(1000).optional(),
  capacityBytes: vine.number().withoutDecimals().min(0).nullable().optional(),
  location: vine.string().trim().maxLength(500).optional(),
  region: vine.string().trim().maxLength(100).optional(),
  bucket: vine.string().trim().maxLength(200).optional(),
  endpoint: vine.string().trim().maxLength(500).optional(),
  accessKeyId: vine.string().trim().maxLength(200).optional(),
  secretAccessKey: vine.string().trim().maxLength(500).optional(),
  forcePathStyle: formBoolean,
  supportsACL: formBoolean,
})

/** Vault limits admin surface (K049-R3): blank clears to the default. */
export const vaultLimitsValidator = vine.create({
  maxFileSizeBytes: vine.number().withoutDecimals().min(0).optional(),
  managedQuotaBytes: vine.number().withoutDecimals().min(0).optional(),
})

export { localConfigValidator, s3ConfigValidator }
