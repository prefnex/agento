import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { ConnectorRegistry } from '#contracts/connector'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import AdminConnectorSettingsTransformer, {
  toAdminConnectorSettings,
} from '#transformers/connections/admin_connector_settings_transformer'
import { pageMessages } from '#services/i18n/page_messages'
import {
  clearConnectorCredentialsValidator,
  saveConnectorCredentialsValidator,
  setConnectionsMaxActiveValidator,
  setConnectorEnabledValidator,
} from '#validators/connections/admin_connector_validators'
import type { Actor } from '#services/actor'

/**
 * Admin → Connectors (K062-Q1 answer A, INT-42 core half): the
 * per-connector OAuth client credentials (encrypted, write-only —
 * blank means unchanged, K060 pattern), each connector's enable
 * toggle, and the `connections_max_active` INT-05 cap. Instance-admin
 * only via the `middleware.admin()` route gate. Env values, when
 * set, override the dashboard row (Q1) and are reported as the
 * source so the admin sees why an edit has no effect.
 */
@inject()
export default class ConnectorsSettingsController {
  constructor(
    private credentials: ConnectorCredentialsService,
    private registry: ConnectorRegistry,
    private adminExtensions: AdminExtensions
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' }
  }

  async show(ctx: HttpContext) {
    const rows = []
    for (const definition of this.registry.list()) {
      rows.push({
        definition,
        enabled: await this.credentials.isEnabled(definition.id),
        credentials: await this.credentials.getPublicStatus(definition.id),
      })
    }
    const pages = await this.adminExtensions.pages(this.actor(ctx))
    const data = new AdminConnectorSettingsTransformer(
      toAdminConnectorSettings(
        rows,
        await this.credentials.getMaxActive(),
        pages.map((page) => ({ ...page }))
      )
    ).toObject()
    // displayNameKey values live in the `connections` namespace, so
    // this admin page loads both `admin` and `connections` messages.
    const props = {
      pageMessages: {
        ...pageMessages(ctx.i18n, 'admin').pageMessages,
        ...pageMessages(ctx.i18n, 'connections').pageMessages,
      },
      ...data,
    }
    return ctx.inertia.render('admin/connectors', props)
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(saveConnectorCredentialsValidator)
    if (!this.registry.has(payload.connectorId)) {
      ctx.session.flash('error', ctx.i18n.t('admin.connectors.errors.unknownConnector'))
      return ctx.response.redirect().back()
    }
    await this.credentials.saveFromAdmin(this.actor(ctx), payload.connectorId, {
      clientId: payload.clientId,
      clientSecret: payload.clientSecret,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async clear(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(clearConnectorCredentialsValidator)
    if (this.registry.has(payload.connectorId)) {
      await this.credentials.saveFromAdmin(this.actor(ctx), payload.connectorId, { clear: true })
    }
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async setEnabled(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(setConnectorEnabledValidator)
    if (!this.registry.has(payload.connectorId)) {
      ctx.session.flash('error', ctx.i18n.t('admin.connectors.errors.unknownConnector'))
      return ctx.response.redirect().back()
    }
    await this.credentials.setEnabled(this.actor(ctx), payload.connectorId, payload.enabled === '1')
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async setMaxActive(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(setConnectionsMaxActiveValidator)
    const parsed = payload.maxActive?.trim() ? Number(payload.maxActive) : null
    const maxActive =
      parsed !== null && Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null
    await this.credentials.setMaxActive(this.actor(ctx), maxActive)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }
}
