import vine from '@vinejs/vine'

export const verifyTwoFactorChallengeValidator = vine.create({
  code: vine.string().trim().minLength(1).maxLength(32),
})

export const confirmTwoFactorValidator = vine.create({
  code: vine.string().trim().minLength(6).maxLength(6),
})
