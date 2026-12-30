import vine from '@vinejs/vine'
import { SCREEN_CONTROL_SUPPORT } from '#contracts/screen_control'

/** Read by the assistant in its instructions, so every text is one short line. */
const line = () =>
  vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(80)
    .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u)
const amount = () => vine.number().withoutDecimals().range([0, 1_000_000])

const deviceSystem = vine.object({
  os: line(),
  version: line().optional(),
  kernel: line().optional(),
  arch: line().optional(),
  desktop: line().optional(),
  displayServer: line().optional(),
  cpu: line().optional(),
  cores: amount().optional(),
  memoryGb: amount().optional(),
  diskGb: amount().optional(),
  language: line().optional(),
})

/** Without `enabled` or `workEnabled`, the app only reports what its system allows now. */
export const updateScreenControlValidator = vine.create({
  enabled: vine.boolean().optional(),
  workEnabled: vine.boolean().optional(),
  support: vine.enum(SCREEN_CONTROL_SUPPORT),
  system: deviceSystem.optional(),
})
