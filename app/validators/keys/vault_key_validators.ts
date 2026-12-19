import vine from '@vinejs/vine'

/**
 * Vault key rotation form (K048, ENC-20/21): the only choice is whether
 * the background job also re-encrypts the file bytes under fresh
 * per-file keys (the leaked-key-with-copies case). Everything else
 * about the rotation is fixed by the service.
 */
export const rotateVaultKeyValidator = vine.create({
  reencryptFiles: vine.boolean().optional(),
})
