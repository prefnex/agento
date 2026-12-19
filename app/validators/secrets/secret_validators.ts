import vine from '@vinejs/vine'

const optionalTextField = (maxLength: number) =>
  vine
    .string()
    .trim()
    .maxLength(maxLength)
    .nullable()
    .optional()
    .transform((value) => (value ? value : undefined))

/**
 * Secret create form (K041, SEC-03/05): label, kind, allowed host and
 * the write-only value. The kind enum has no `password` value by
 * design (SEC-05). The service re-validates the exact-one-host rule,
 * non-empty value and the BYOK provider binding; the form only bounds
 * field shapes. `expiresAt` rides as an ISO datetime string.
 */
export const createUserSecretValidator = vine.create({
  label: vine.string().trim().minLength(1).maxLength(120),
  kind: vine.enum(['oauth_access', 'oauth_refresh', 'api_key', 'byok'] as const),
  allowedHost: vine.string().trim().minLength(1).maxLength(255),
  value: vine.string().minLength(1).maxLength(8192),
  aiProviderId: optionalTextField(64),
  connectionId: optionalTextField(64),
  expiresAt: optionalTextField(64),
})

/** Secret rotate form: the replacement value only (edit = replace). */
export const rotateUserSecretValidator = vine.create({
  value: vine.string().minLength(1).maxLength(8192),
})
