import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { urlFor } from '@adonisjs/core/services/url_builder'
import { appActor } from '#controllers/api/v1/app_actor'
import { ConnectorRegistry } from '#contracts/connector'
import ConnectionService from '#services/connections/connection_service'
import env from '#start/env'
import {
  toAvailableConnectorResource,
  toConnectionResource,
} from '#transformers/connections/connection_transformer'
import {
  appDisconnectConnectionValidator,
  connectionBrowserUrlValidator,
  grantPermissionValidator,
  revokePermissionValidator,
  setAccessLevelValidator,
} from '#validators/connections/connection_validators'

@inject()
export default class ConnectionsController {
  constructor(
    private connections: ConnectionService,
    private registry: ConnectorRegistry
  ) {}

  /** The app has no translation files, so names and notes go out as text. */
  async index(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const available = await this.connections.listAvailable(actor)
    const summaries = await this.connections.listConnections(actor)
    const text = (key: string | null) => (key ? ctx.i18n.t(key) : null)
    return ctx.serialize({
      available: available.map((entry) => {
        const { displayNameKey, scopeNoteKey, ...rest } = toAvailableConnectorResource(entry)
        return { ...rest, name: text(displayNameKey), scopeNote: text(scopeNoteKey) }
      }),
      connections: summaries.map((summary) => {
        const definition = this.registry.get(summary.connection.connector)
        const { displayNameKey, scopeNoteKey, ...rest } = toConnectionResource(
          summary,
          definition?.tools,
          definition?.scopeNoteKey
        )
        return { ...rest, name: text(displayNameKey), scopeNote: text(scopeNoteKey) }
      }),
    })
  }

  /**
   * The page to open in the browser (API-21). It carries no sign-in: whoever
   * is signed in there connects their own account. What can't start is
   * refused here, not in the browser.
   */
  async browserUrl(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { connector } = ctx.params
    const { intent, connectionId } = await ctx.request.validateUsing(connectionBrowserUrlValidator)
    await this.connections.authorizationFor(actor, {
      connector,
      intent,
      connectionId: connectionId ?? null,
    })
    const path = urlFor(
      'connections.oauth.start',
      { connector },
      { qs: connectionId ? { intent, connectionId } : { intent } }
    )
    return ctx.serialize({ url: new URL(path, env.get('APP_URL')).href })
  }

  /** Lowering applies now. Raising needs the provider's page: `browser-url` with `upgrade` (INT-11). */
  async setAccessLevel(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { accessLevel } = await ctx.request.validateUsing(setAccessLevelValidator)
    await this.connections.setAccessLevel(actor, ctx.params.id, accessLevel)
    return ctx.response.noContent()
  }

  async disconnect(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const options = await ctx.request.validateUsing(appDisconnectConnectionValidator)
    const outcome = await this.connections.disconnect(actor, ctx.params.id, options)
    return ctx.serialize({
      stoppedTasks: outcome.stoppedTaskTitles,
      stoppedMonitors: outcome.stoppedMonitorTitles,
    })
  }

  async grantPermission(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { permission, resource } = await ctx.request.validateUsing(grantPermissionValidator)
    await this.connections.grantPermission(actor, ctx.params.id, permission, resource || null)
    return ctx.response.noContent()
  }

  async revokePermission(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { permission, resource } = await ctx.request.validateUsing(revokePermissionValidator)
    await this.connections.revokePermission(actor, ctx.params.id, permission, resource || null)
    return ctx.response.noContent()
  }
}
