import type { HttpContext } from '@adonisjs/core/http'
import type { AllyDriverContract } from '@adonisjs/ally/types'
import type { ConnectorDefinition } from '#contracts/connector'

/**
 * Typed refresh failure (K062-R7): `transient` failures (network,
 * provider 5xx/429) are retryable and must NOT stop the connection;
 * terminal auth failures (`invalid_grant`, revoked-grant 401s) stop
 * it (INT-23). The connection service classifies on this flag only.
 */
export class ConnectorRefreshError extends Error {
  readonly transient: boolean
  readonly status: number | null

  constructor(message: string, options: { transient: boolean; status?: number | null }) {
    super(message)
    this.name = 'ConnectorRefreshError'
    this.transient = options.transient
    this.status = options.status ?? null
  }
}

/** Resolved OAuth client application credentials (K062-Q1, never logged). */
export interface ConnectorOAuthCredentials {
  clientId: string
  clientSecret: string
}

/** Plain token bundle handed from the transport to the connection service. */
export interface OAuthTokenBundle {
  accessToken: string
  refreshToken: string | null
  expiresAt: Date | null
}

/** Plain provider-profile summary handed from the transport to the service. */
export interface OAuthExternalAccount {
  externalAccountId: string
  /** Provider-side display label (email or name), when available. */
  label: string | null
}

/**
 * The Ally-facing transport contract (K062, CN-02): the framework's
 * only seam to `@adonisjs/ally`. The Ally implementation lives under
 * `app/integrations/connectors/` and is bound by the connections
 * provider (ARC-21 — services never import integrations). Drivers are
 * built per request through an `AllyManager` holding only the one
 * connector being linked, with credentials resolved lazily, so a
 * connector with no configured OAuth app never breaks boot and its
 * tile simply refuses to connect (K062-Q1).
 *
 * `createDriver` needs the live HTTP context (Ally drivers read the
 * state cookie from it); everything after the provider redirect is
 * plain data: the controller exchanges the code through the driver,
 * then hands the token bundle + external account to the connection
 * service, which owns storage, limits and cascades.
 */
export abstract class ConnectorOAuthTransport {
  abstract createDriver(
    ctx: HttpContext,
    definition: ConnectorDefinition,
    credentials: ConnectorOAuthCredentials,
    redirectUri: string
  ): AllyDriverContract<any, any>

  /**
   * Exchanges a refresh token for a fresh access token (SCR-07).
   * Throws `ConnectorRefreshError`: transient failures surface as
   * retryable (no stopped state); terminal auth failures are what
   * the connection service turns into the INT-23 stopped state.
   */
  abstract refreshAccessToken(
    definition: ConnectorDefinition,
    credentials: ConnectorOAuthCredentials,
    refreshToken: string
  ): Promise<OAuthTokenBundle>
}
