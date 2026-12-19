import type { ApplicationService } from '@adonisjs/core/types'
import { ConnectorRegistry } from '#contracts/connector'
import { ConnectorOAuthTransport } from '#contracts/connector_oauth_transport'
import StaticConnectorRegistry from '#integrations/connectors/connector_registry'
import AllyConnectorTransport from '#integrations/connectors/ally_connector_transport'

/**
 * Binds the connector framework contracts (K062, ARC-21): the static
 * registry of connector definitions and the Ally-backed OAuth
 * transport. Drivers are still created lazily per request from
 * resolved credentials (K062-Q1) — this provider registers no
 * provider app and touches no network at boot, so an instance with
 * zero connectors configured boots exactly as before (INT-09).
 */
export default class ConnectionsProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(ConnectorRegistry, () => new StaticConnectorRegistry())
    this.app.container.singleton(ConnectorOAuthTransport, () => new AllyConnectorTransport())
  }
}
