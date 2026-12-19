import { ConnectorRegistry, type ConnectorDefinition } from '#contracts/connector'
import { CONNECTOR_DEFINITIONS } from '#integrations/connectors/connector_definitions'

/**
 * The static connector registry (K062): binds the
 * {@link ConnectorRegistry} contract to the registered definitions.
 * A later connector module registers by adding its definition (and
 * tools) here — the framework services never change (CN-01, INT-09).
 */
export default class StaticConnectorRegistry extends ConnectorRegistry {
  private readonly byId: Map<string, ConnectorDefinition>

  constructor(definitions: ConnectorDefinition[] = CONNECTOR_DEFINITIONS) {
    super()
    this.byId = new Map(definitions.map((definition) => [definition.id, definition]))
  }

  list(): ConnectorDefinition[] {
    return [...this.byId.values()]
  }

  get(connectorId: string): ConnectorDefinition | null {
    return this.byId.get(connectorId) ?? null
  }

  has(connectorId: string): boolean {
    return this.byId.has(connectorId)
  }
}
