import vine from '@vinejs/vine'
import { SCREEN_CONTROL_SUPPORT } from '#contracts/screen_control'

/** Without `enabled`, the app only reports what its system allows now. */
export const updateScreenControlValidator = vine.create({
  enabled: vine.boolean().optional(),
  support: vine.enum(SCREEN_CONTROL_SUPPORT),
})
