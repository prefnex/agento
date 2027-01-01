import type { ApprovalPreview } from '#contracts/approval_preview'
import type { AssistantToolContext } from '#contracts/assistant_tool'
import type ConnectionService from '#services/connections/connection_service'
import type ConnectorCredentialsService from '#services/connections/connector_credentials_service'

interface PreviewDeps {
  connections: ConnectionService
  credentials: ConnectorCredentialsService
}

interface PreviewTarget {
  connector: string
  permission: string
}

/**
 * Opens the account a tool call would act on, to name what it is about.
 * It uses the permission the action itself needs, and writes no activity:
 * nothing has happened yet.
 */
export async function previewFromAccount(
  deps: PreviewDeps,
  ctx: AssistantToolContext,
  args: Record<string, unknown>,
  { connector, permission }: PreviewTarget,
  read: (
    auth: { accessToken: string },
    connection: { id: string; label: string }
  ) => Promise<ApprovalPreview>
): Promise<ApprovalPreview | null> {
  if (!(await deps.credentials.isEnabled(connector as never))) {
    return null
  }
  const named = args.connectionId ?? args.accountRef
  const connection = await deps.connections.resolveConnectionForTool({
    userId: ctx.userId,
    connector: connector as never,
    reference: ctx.gatedConnectionId ?? (typeof named === 'string' ? named : null),
    permission,
  })
  const account = connection.label
  try {
    const accessToken = await deps.connections.getUsableAccessToken(
      { userId: ctx.userId, via: 'channel' },
      connection.id,
      permission
    )
    return { account, ...(await read({ accessToken }, connection)) }
  } catch {
    // The account is known even when the service does not answer.
    return { account }
  }
}
