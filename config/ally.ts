import { defineConfig } from '@adonisjs/ally'

/**
 * Ally base config (K062, CN-02): intentionally carries NO drivers.
 * Connector OAuth drivers are registered lazily per request by the
 * connector transport from the per-connector credentials resolved
 * through `ConnectorCredentialsService` (dashboard → env, K062-Q1),
 * so a connector with no configured OAuth app never breaks boot and
 * `ctx.ally` simply has no pre-registered providers.
 */
export default defineConfig({})
