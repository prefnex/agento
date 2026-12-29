import vine from '@vinejs/vine'

/**
 * What the app adds to `/app/authorize` (T109 API-20). PKCE is required,
 * and `plain` is not accepted.
 */
export const browserSignInRequestValidator = vine.create({
  state: vine
    .string()
    .regex(/^[\w.~-]+$/)
    .minLength(16)
    .maxLength(128),
  code_challenge: vine.string().regex(/^[\w-]{43}$/),
  code_challenge_method: vine.literal('S256'),
})

export const browserSignInExchangeValidator = vine.create({
  code: vine.string().maxLength(64),
  codeVerifier: vine
    .string()
    .regex(/^[\w.~-]+$/)
    .minLength(43)
    .maxLength(128),
})
