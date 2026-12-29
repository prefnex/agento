import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import env from '#start/env'
import { ConnectorRegistry } from '#contracts/connector'
import { ConnectorOAuthTransport } from '#contracts/connector_oauth_transport'
import type { OAuthIntent } from '#services/connections/connection_service'
import { forgetReturn } from '#middleware/remember_return_middleware'
import ConnectionService from '#services/connections/connection_service'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import ConnectionTransformer, {
  AvailableConnectorTransformer,
  toAvailableConnectorResource,
  toConnectionResource,
} from '#transformers/connections/connection_transformer'
import { pageMessages } from '#services/i18n/page_messages'
import {
  disconnectConnectionValidator,
  grantPermissionValidator,
  revokePermissionValidator,
  setAccessLevelValidator,
} from '#validators/connections/connection_validators'
import InvalidConnectionRequestException from '#exceptions/connections/invalid_connection_request_exception'
import ConnectionNotFoundException from '#exceptions/connections/connection_not_found_exception'
import type { Actor } from '#services/actor'

const OAUTH_STATE_SESSION_KEY = 'connector_oauth_state'
const ERROR_KEYS: Record<string, string> = {
  unknown_connector: 'connections.errors.unknownConnector',
  connector_disabled: 'connections.errors.disabled',
  connector_not_configured: 'connections.errors.notConfigured',
  already_connected: 'connections.errors.alreadyConnected',
  connection_limit: 'connections.errors.limitReached',
  invalid_access_level: 'connections.errors.invalidAccessLevel',
  invalid_permission: 'connections.errors.invalidPermission',
  oauth_state_invalid: 'connections.errors.oauthState',
  oauth_failed: 'connections.errors.oauthFailed',
  connection_revoked: 'connections.errors.revoked',
  account_mismatch: 'connections.errors.accountMismatch',
  token_refresh_failed: 'connections.errors.oauthFailed',
}

interface OAuthState {
  userId: string
  connector: string
  intent: OAuthIntent
  connectionId: string | null
  requestedScopes: string[]
}

/**
 * Connections dashboard + OAuth entry points (K062, screens §3.10,
 * INT-04/06): the available tiles and connected list, the official
 * provider-page link flow (start → Ally redirect → callback lands
 * back with a toast), access-level changes (writes route through an
 * incremental OAuth round), fine-grained permission toggles, and
 * disconnect with the INT-22 memory question. The controller owns
 * HTTP + the Ally driver dance only — every rule lives in
 * `ConnectionService` (ARC-01).
 */
@inject()
export default class ConnectionsController {
  constructor(
    private connections: ConnectionService,
    private credentials: ConnectorCredentialsService,
    private registry: ConnectorRegistry,
    private transport: ConnectorOAuthTransport
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'dashboard' }
  }

  async index(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const [available, summaries] = await Promise.all([
      this.connections.listAvailable(actor),
      this.connections.listConnections(actor),
    ])
    return ctx.inertia.render('connections/index', {
      available: available.map((entry) =>
        new AvailableConnectorTransformer(toAvailableConnectorResource(entry)).toObject()
      ),
      connections: summaries.map((summary) =>
        new ConnectionTransformer(
          toConnectionResource(
            summary,
            this.registry.get(summary.connection.connector)?.tools ?? [],
            this.registry.get(summary.connection.connector)?.scopeNoteKey ?? null
          )
        ).toObject()
      ),
      ...pageMessages(ctx.i18n, 'connections'),
    })
  }

  /** INT-04: sends the browser to the provider's official page (least scopes first). */
  async start(ctx: HttpContext) {
    forgetReturn(ctx)
    const actor = this.actor(ctx)
    const connectorId = String(ctx.params.connector ?? '')
    const intent = (ctx.request.input('intent') as string | undefined) ?? 'connect'
    const connectionId = (ctx.request.input('connectionId') as string | undefined) ?? null

    try {
      const definition = await this.connections.assertConnectable(
        actor,
        connectorId,
        intent === 'upgrade' || intent === 'reconnect' ? intent : 'connect'
      )
      const credentials = await this.credentials.resolveCredentials(connectorId)
      if (!credentials) {
        throw new InvalidConnectionRequestException('connector_not_configured')
      }

      let scopes = definition.readScopes
      let targetConnectionId: string | null = null
      if (intent === 'upgrade' || intent === 'reconnect') {
        const connection = connectionId
          ? await this.connections.getForUser(actor, connectionId)
          : null
        if (!connection || connection.connector !== connectorId) {
          throw new ConnectionNotFoundException()
        }
        targetConnectionId = connection.id
        if (intent === 'upgrade') {
          const added = this.connections.upgradeScopesFor(connection)
          scopes = added.length > 0 ? added : definition.readScopes
        } else {
          scopes =
            connection.grantedScopeList.length > 0
              ? connection.grantedScopeList
              : connection.accessLevel === 'write'
                ? [...definition.readScopes, ...definition.writeScopes]
                : definition.readScopes
        }
      }

      const state: OAuthState = {
        userId: actor.userId,
        connector: connectorId,
        intent: intent === 'upgrade' || intent === 'reconnect' ? intent : 'connect',
        connectionId: targetConnectionId,
        requestedScopes: scopes,
      }
      ctx.session.put(OAUTH_STATE_SESSION_KEY, state)

      const driver = this.transport.createDriver(
        ctx,
        definition,
        credentials,
        this.callbackUrl(connectorId)
      )
      await driver.redirect((request) => {
        request.scopes(scopes)
        for (const [key, value] of Object.entries(definition.authorizeParams ?? {})) {
          request.param(key, value)
        }
        // K062-R2: Google incremental authorization must return the
        // full granted set (previously-granted scopes included).
        if (intent === 'upgrade' && definition.allyDriver === 'google') {
          request.param('include_granted_scopes', 'true')
        }
      })
      return ctx.response
    } catch (error) {
      if (error instanceof InvalidConnectionRequestException) {
        ctx.session.flash('error', ctx.i18n.t(ERROR_KEYS[error.reason] ?? ERROR_KEYS.oauth_failed))
        return ctx.response.redirect().back()
      }
      if (error instanceof ConnectionNotFoundException) {
        ctx.session.flash('error', ctx.i18n.t('connections.errors.notFound'))
        return ctx.response.redirect().back()
      }
      throw error
    }
  }

  /** Provider redirect lands here: exchange, store, toast, back to the dashboard. */
  async callback(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const connectorId = String(ctx.params.connector ?? '')
    const stored = ctx.session.get(OAUTH_STATE_SESSION_KEY) as OAuthState | undefined
    ctx.session.forget(OAUTH_STATE_SESSION_KEY)

    const fail = (key: string) => {
      ctx.session.flash('error', ctx.i18n.t(key))
      return ctx.response.redirect().withQs(false).toRoute('connections.index')
    }

    if (!stored || stored.userId !== actor.userId || stored.connector !== connectorId) {
      return fail(ERROR_KEYS.oauth_state_invalid)
    }
    const definition = this.registry.get(connectorId)
    if (!definition) {
      return fail(ERROR_KEYS.unknown_connector)
    }
    const credentials = await this.credentials.resolveCredentials(connectorId)
    if (!credentials) {
      return fail(ERROR_KEYS.connector_not_configured)
    }

    const driver = this.transport.createDriver(
      ctx,
      definition,
      credentials,
      this.callbackUrl(connectorId)
    )
    if (driver.accessDenied() || driver.stateMisMatch() || driver.hasError()) {
      return fail(ERROR_KEYS.oauth_failed)
    }

    let externalUser
    try {
      externalUser = await driver.user()
    } catch {
      return fail(ERROR_KEYS.oauth_failed)
    }
    const token = externalUser.token as {
      token: string
      refreshToken?: string
      expiresIn?: number
      expiresAt?: Date
      scope?: unknown
      scopes?: unknown
    }
    // K062-R2: granted scopes come from the PROVIDER token response
    // (Google returns the full granted set in `scope`), never from
    // what we requested. Scope-less providers (Notion) fall back to
    // the requested list of this round.
    const providerScopes =
      typeof token.scope === 'string' && token.scope.trim()
        ? token.scope.trim().split(/\s+/)
        : Array.isArray(token.scopes) &&
            token.scopes.every((scope): scope is string => typeof scope === 'string')
          ? token.scopes
          : null
    const grantedScopes = providerScopes ?? stored.requestedScopes
    const label = externalUser.email || externalUser.name || externalUser.nickName || definition.id
    const accessExpiresAt = token.expiresAt
      ? token.expiresAt
      : typeof token.expiresIn === 'number'
        ? new Date(Date.now() + token.expiresIn * 1000)
        : null

    try {
      await this.connections.completeOAuth(actor, {
        connector: connectorId,
        intent: stored.intent,
        connectionId: stored.connectionId,
        externalAccountId: String(externalUser.id),
        label,
        accessToken: token.token,
        refreshToken: token.refreshToken ?? null,
        accessExpiresAt,
        grantedScopes,
      })
    } catch (error) {
      if (error instanceof InvalidConnectionRequestException) {
        return fail(ERROR_KEYS[error.reason] ?? ERROR_KEYS.oauth_failed)
      }
      if (error instanceof ConnectionNotFoundException) {
        return fail('connections.errors.notFound')
      }
      throw error
    }

    ctx.session.flash(
      'success',
      ctx.i18n.t(
        stored.intent === 'connect'
          ? 'connections.connectedToast'
          : stored.intent === 'upgrade'
            ? 'connections.upgradedToast'
            : 'connections.reconnectedToast'
      )
    )
    return ctx.response.redirect().withQs(false).toRoute('connections.index')
  }

  async setAccessLevel(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const connectionId = String(ctx.params.id)
    const payload = await ctx.request.validateUsing(setAccessLevelValidator)
    const connection = await this.connections.getForUser(actor, connectionId)

    if (payload.accessLevel === 'write' && connection.accessLevel === 'read') {
      // INT-11: raising needs the added scopes — route through the
      // incremental OAuth round instead of flipping a column.
      return ctx.response
        .redirect()
        .withQs(false)
        .toRoute('connections.oauth.start', [connection.connector], {
          qs: { intent: 'upgrade', connectionId: connection.id },
        })
    }

    await this.connections.setAccessLevel(actor, connectionId, payload.accessLevel)
    ctx.session.flash('success', ctx.i18n.t('connections.accessLevelSaved'))
    return ctx.response.redirect().back()
  }

  async disconnect(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const connectionId = String(ctx.params.id)
    const payload = await ctx.request.validateUsing(disconnectConnectionValidator)
    const outcome = await this.connections.disconnect(actor, connectionId, {
      eraseMemories: payload.eraseMemories === '1',
    })
    ctx.session.flash(
      'success',
      ctx.i18n.t('connections.disconnected', {
        tasks: outcome.stoppedTaskTitles.join(ctx.i18n.locale === 'ar' ? '، ' : ', '),
        monitors: outcome.stoppedMonitorTitles.join(ctx.i18n.locale === 'ar' ? '، ' : ', '),
      })
    )
    return ctx.response.redirect().back()
  }

  async grantPermission(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const payload = await ctx.request.validateUsing(grantPermissionValidator)
    try {
      await this.connections.grantPermission(
        actor,
        String(ctx.params.id),
        payload.permission,
        payload.resource?.trim() ? payload.resource : null
      )
      ctx.session.flash('success', ctx.i18n.t('connections.permissionSaved'))
    } catch (error) {
      if (error instanceof InvalidConnectionRequestException) {
        ctx.session.flash('error', ctx.i18n.t(ERROR_KEYS.invalid_permission))
      } else {
        throw error
      }
    }
    return ctx.response.redirect().back()
  }

  async revokePermission(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const payload = await ctx.request.validateUsing(revokePermissionValidator)
    await this.connections.revokePermission(
      actor,
      String(ctx.params.id),
      payload.permission,
      payload.resource?.trim() ? payload.resource : null
    )
    ctx.session.flash('success', ctx.i18n.t('connections.permissionSaved'))
    return ctx.response.redirect().back()
  }

  private callbackUrl(connectorId: string): string {
    const appUrl = env.get('APP_URL') ?? ''
    return `${appUrl.replace(/\/+$/, '')}/connections/${connectorId}/callback`
  }
}
