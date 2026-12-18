import vine from '@vinejs/vine'

/**
 * Shared rules for email and password (mirrors `app/validators/user.ts`).
 */
const email = () => vine.string().trim().email().maxLength(254)
const password = () => vine.string().minLength(8).maxLength(32)

export const forgotPasswordValidator = vine.create({
  email: email(),
})

export const resetPasswordValidator = vine.create({
  token: vine.string().trim().minLength(1),
  password: password(),
  passwordConfirmation: password().sameAs('password'),
})

export const reauthValidator = vine.create({
  password: vine.string(),
})

export const changePasswordValidator = vine.create({
  currentPassword: vine.string(),
  password: password(),
  passwordConfirmation: password().sameAs('password'),
})

export const changeEmailValidator = vine.create({
  newEmail: email(),
})
