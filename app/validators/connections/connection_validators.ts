import vine from '@vinejs/vine'
import { OAUTH_INTENTS } from '#services/connections/connection_service'

const optionalTrimmed = (max: number) => vine.string().trim().maxLength(max).optional()

/**
 * Connection dashboard forms (K062): access-level segmented choice,
 * the disconnect dialog's INT-22 erase opt-in (sent as `1`/`0`), and
 * the detail sheet's fine-grained permission grant/revoke. Semantic
 * rules (permission belongs to this connector/level) are the
 * service's call.
 */
export const setAccessLevelValidator = vine.create({
  accessLevel: vine.enum(['read', 'write']),
})

export const disconnectConnectionValidator = vine.create({
  eraseMemories: vine.enum(['1', '0']).optional(),
})

export const grantPermissionValidator = vine.create({
  permission: vine.string().trim().minLength(1).maxLength(60),
  resource: optionalTrimmed(200),
})

export const revokePermissionValidator = vine.create({
  permission: vine.string().trim().minLength(1).maxLength(60),
  resource: optionalTrimmed(200),
})

/** The app's round on the provider's page (K101). */
export const connectionBrowserUrlValidator = vine.create({
  intent: vine.enum(OAUTH_INTENTS),
  connectionId: vine.string().uuid().optional().requiredWhen('intent', '!=', 'connect'),
})

export const appDisconnectConnectionValidator = vine.create({
  eraseMemories: vine.boolean({ strict: true }).optional(),
})
