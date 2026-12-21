import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import type { Actor } from '#services/actor'
import ConnectionService from '#services/connections/connection_service'
import ConnectorGateException from '#exceptions/connections/connector_gate_exception'

export interface ConnectionToolDeps {
  connections: ConnectionService
}

export type ConnectionToolDepsResolver = () => Promise<ConnectionToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveConnectionToolDepsFromContainer(): Promise<ConnectionToolDeps> {
  return { connections: await app.container.make(ConnectionService) }
}

function actorFor(ctx: AssistantToolContext): Actor {
  return { userId: ctx.userId, via: 'channel' }
}

/**
 * `list_connections` (K062, INT-06 chat half): the owner's linked
 * accounts with connector, label, access level, status, granted
 * permissions and last-used time — never tokens or external ids
 * beyond the account label (SCR-05). Non-sensitive read.
 */
export class ListConnectionsTool implements AssistantTool {
  name = 'list_connections'
  category = 'connections' as const
  summary = 'List connected external accounts'
  description =
    "List the user's connected external accounts (connectors) with their label, access level (read or write), status, granted permissions and last-used time. Use the returned id or label when a later action must name a specific account."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = { type: 'object', properties: {}, additionalProperties: false }
  parametersValidator = vine.create({})

  constructor(private resolveDeps: ConnectionToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, _args: Record<string, unknown>): Promise<unknown> {
    const { connections } = await this.resolveDeps()
    const summaries = await connections.listConnections(actorFor(ctx))
    return {
      outcome: 'listed',
      connections: summaries.map((summary) => ({
        id: summary.connection.id,
        connector: summary.connection.connector,
        label: summary.connection.label,
        accessLevel: summary.connection.accessLevel,
        status: summary.connection.status,
        lastUsedAt: summary.connection.lastUsedAt?.toISO() ?? null,
        permissions: summary.permissions.map((grant) => grant.permission),
      })),
    }
  }
}

/**
 * `resolve_connection` (K062, INT-05): resolves WHICH account of a
 * connector a request means. An exact id/label match wins; with
 * several candidates and no precise reference it refuses with the
 * candidate list instead of guessing — the model should ask the
 * user to pick. Non-sensitive read.
 */
export class ResolveConnectionTool implements AssistantTool {
  name = 'resolve_connection'
  category = 'connections' as const
  summary = 'Resolve which connected account to use'
  description =
    'Resolve which connected account of a connector service the user means, by account id or label from list_connections. If several accounts exist and the reference is not exact, returns outcome "ambiguous_connection" with the candidate list — ask the user to choose instead of guessing.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      connector: { type: 'string' },
      reference: { type: 'string' },
    },
    required: ['connector'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    connector: vine.string().trim().minLength(1).maxLength(60),
    reference: vine.string().trim().maxLength(200).optional(),
  })

  constructor(private resolveDeps: ConnectionToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { connections } = await this.resolveDeps()
    try {
      const connection = await connections.resolveConnectionForTool({
        userId: ctx.userId,
        connector: String(args.connector),
        reference: (args.reference as string | undefined) ?? null,
      })
      return {
        outcome: 'resolved',
        connectionId: connection.id,
        connector: connection.connector,
        label: connection.label,
        accessLevel: connection.accessLevel,
      }
    } catch (error) {
      if (error instanceof ConnectorGateException) {
        return { outcome: error.gateCode, ...error.toPayload() }
      }
      throw error
    }
  }
}

/** Every K062 connection tool, registered in the AI provider (AG-02). */
export function createConnectionTools(resolveDeps: ConnectionToolDepsResolver): AssistantTool[] {
  return [new ListConnectionsTool(resolveDeps), new ResolveConnectionTool(resolveDeps)]
}
