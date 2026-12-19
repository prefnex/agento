import type { HttpContext } from '@adonisjs/core/http'
import { AllyManager } from '@adonisjs/ally'
import { Oauth2Driver } from '@adonisjs/ally'
import type {
  AllyDriverContract,
  AllyUserContract,
  Oauth2AccessToken,
  Oauth2DriverConfig,
} from '@adonisjs/ally/types'
import { GoogleDriver } from '@adonisjs/ally/drivers/google'
import { FacebookDriver } from '@adonisjs/ally/drivers/facebook'
import type { ConnectorDefinition } from '#contracts/connector'
import {
  ConnectorOAuthTransport,
  ConnectorRefreshError,
  type ConnectorOAuthCredentials,
  type OAuthTokenBundle,
} from '#contracts/connector_oauth_transport'

/**
 * Generic OAuth2 driver for providers Ally ships no driver for (the
 * Notion OAuth flow, K062): the token response itself identifies the
 * authorized workspace (`bot_id` / `workspace_id`), so `user()` reads
 * the exchange result rather than a userinfo endpoint.
 */
class GenericOauth2Driver extends Oauth2Driver<Oauth2AccessToken, string> {
  protected stateCookieName = 'connector_oauth_state'
  protected stateParamName = 'state'
  protected errorParamName = 'error'
  protected codeParamName = 'code'
  protected authorizeUrl: string
  protected accessTokenUrl: string
  protected scopeParamName = 'scope'
  protected scopesSeparator = ' '

  constructor(
    ctx: HttpContext,
    config: Oauth2DriverConfig,
    urls: { authorizeUrl: string; accessTokenUrl: string }
  ) {
    super(ctx, config)
    this.authorizeUrl = urls.authorizeUrl
    this.accessTokenUrl = urls.accessTokenUrl
    this.loadState()
  }

  accessDenied(): boolean {
    return this.getError() === 'access_denied'
  }

  async user(): Promise<AllyUserContract<Oauth2AccessToken>> {
    const token = await this.accessToken()
    const externalId = token.bot_id ?? token.workspace_id ?? token.original?.bot_id
    if (!externalId) {
      throw new Error('provider response carries no account id')
    }
    return {
      id: String(externalId),
      nickName: '',
      name: typeof token.workspace_name === 'string' ? token.workspace_name : 'Notion',
      email: null,
      emailVerificationState: 'unsupported',
      avatarUrl: null,
      token,
      original: token.original ?? token,
    }
  }

  async userFromToken(token: string): Promise<AllyUserContract<{ token: string; type: 'bearer' }>> {
    return {
      id: '',
      nickName: '',
      name: '',
      email: null,
      emailVerificationState: 'unsupported',
      avatarUrl: null,
      token: { token, type: 'bearer' },
      original: {},
    }
  }
}

/** Token endpoints for refresh-on-use, keyed by Ally driver (SCR-07). */
const REFRESH_TOKEN_URLS: Record<string, string> = {
  google: 'https://oauth2.googleapis.com/token',
}

/**
 * The Ally-backed OAuth transport (K062, CN-02): builds a one-driver
 * `AllyManager` per request from the resolved credentials, so
 * drivers exist only for connectors with a configured OAuth app and
 * boot never depends on provider config. Refresh talks to the
 * provider token endpoint directly (the Ally OAuth2 client exposes
 * code exchange, not refresh grants).
 */
export default class AllyConnectorTransport extends ConnectorOAuthTransport {
  createDriver(
    ctx: HttpContext,
    definition: ConnectorDefinition,
    credentials: ConnectorOAuthCredentials,
    redirectUri: string
  ): AllyDriverContract<any, any> {
    const config = {
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      callbackUrl: redirectUri,
    }
    const factories: Record<string, (driverCtx: HttpContext) => AllyDriverContract<any, any>> = {}
    switch (definition.allyDriver) {
      case 'google':
        factories.google = (driverCtx) => new GoogleDriver(driverCtx, config)
        break
      case 'facebook':
        factories.facebook = (driverCtx) => new FacebookDriver(driverCtx, config)
        break
      case 'notion':
        factories.notion = (driverCtx) =>
          new GenericOauth2Driver(driverCtx, config, {
            authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
            accessTokenUrl: 'https://api.notion.com/v1/oauth/token',
          })
        break
      default:
        throw new Error(`unsupported ally driver: ${definition.allyDriver}`)
    }
    // One `AllyManager`, one driver: registration stays lazy and a
    // missing OAuth app for another connector cannot affect this flow.
    const manager = new AllyManager(factories as never, ctx)
    return manager.use(definition.allyDriver as never) as AllyDriverContract<any, any>
  }

  async refreshAccessToken(
    definition: ConnectorDefinition,
    credentials: ConnectorOAuthCredentials,
    refreshToken: string
  ): Promise<OAuthTokenBundle> {
    const tokenUrl = REFRESH_TOKEN_URLS[definition.allyDriver]
    if (!tokenUrl) {
      throw new ConnectorRefreshError('connector does not support token refresh', {
        transient: false,
      })
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    })
    let response: Response
    try {
      response = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      })
    } catch {
      // Network failure reaching the provider: retryable (K062-R7).
      throw new ConnectorRefreshError('token refresh request failed', { transient: true })
    }
    if (!response.ok) {
      // Google reports the OAuth error code in the JSON body
      // (`invalid_grant` = the grant was revoked → terminal).
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null
      const code = typeof payload?.error === 'string' ? payload.error : null
      const transient = response.status >= 500 || response.status === 429
      throw new ConnectorRefreshError(
        code
          ? `token refresh failed: ${code}`
          : `token refresh failed with status ${response.status}`,
        { transient, status: response.status }
      )
    }
    const payload = (await response.json()) as {
      access_token?: unknown
      refresh_token?: unknown
      expires_in?: unknown
    }
    if (typeof payload.access_token !== 'string' || !payload.access_token) {
      throw new Error('token refresh response carries no access token')
    }
    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : null
    return {
      accessToken: payload.access_token,
      refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : null,
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    }
  }
}
