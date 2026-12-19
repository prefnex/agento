import vine from '@vinejs/vine'

/**
 * Admin connectors page forms (K062-Q1): per-connector OAuth client
 * credentials (blank = unchanged, K041 rotate semantics), the
 * INT-42 enable toggle, and the INT-05 `connections_max_active`
 * cap (blank/0 = unlimited, parsed by the controller). Connector
 * ids are validated against the registry in the service layer.
 */
export const saveConnectorCredentialsValidator = vine.create({
  connectorId: vine.string().trim().minLength(1).maxLength(60),
  clientId: vine.string().trim().maxLength(500).optional(),
  clientSecret: vine.string().trim().maxLength(1000).optional(),
})

export const clearConnectorCredentialsValidator = vine.create({
  connectorId: vine.string().trim().minLength(1).maxLength(60),
})

export const setConnectorEnabledValidator = vine.create({
  connectorId: vine.string().trim().minLength(1).maxLength(60),
  enabled: vine.enum(['1', '0']),
})

export const setConnectionsMaxActiveValidator = vine.create({
  maxActive: vine.string().trim().maxLength(12).optional(),
})
