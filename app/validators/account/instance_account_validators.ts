import vine from '@vinejs/vine'

/**
 * Admin-created account (K183): the owner adds a family account
 * directly. Password rules mirror public registration
 * (`app/validators/user.ts`); there is no seat-count rule here
 * (OSS-01) — admission is the instance admin's decision (OSS-08).
 */
export const createInstanceAccountValidator = vine.create({
  fullName: vine.string().trim().maxLength(120).optional(),
  email: vine.string().trim().email().maxLength(254),
  password: vine.string().minLength(8).maxLength(32),
  passwordConfirmation: vine.string().sameAs('password'),
  locale: vine.enum(['ar', 'en'] as const).optional(),
  timezone: vine.string().trim().maxLength(64).optional(),
})

/** Primary managed storage selection (K183, FS-11): one backend id. */
export const setPrimaryStorageBackendValidator = vine.create({
  backendId: vine.string().trim().uuid(),
})
