import vine from '@vinejs/vine'

export const verifyTwoFactorChallengeValidator = vine.create({
  code: vine.string().trim().minLength(1).maxLength(32),
})

/** The API's second step: it names its pending sign-in (T109 API-14). */
export const completeTwoFactorSignInValidator = vine.create({
  challenge: vine.string().maxLength(64),
  code: vine.string().trim().minLength(1).maxLength(32),
})

export const confirmTwoFactorValidator = vine.create({
  code: vine.string().trim().minLength(6).maxLength(6),
})
