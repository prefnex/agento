import vine from '@vinejs/vine'

export const setLocaleValidator = vine.create({
  locale: vine.enum(['ar', 'en']),
})
