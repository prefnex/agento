import type { ApplicationService } from '@adonisjs/core/types'
import AiGateway from '#contracts/ai_gateway'
import UsageLifecycle from '#contracts/extensions/usage_lifecycle'
import ProviderPolicy from '#contracts/extensions/provider_policy'
import AiRouting from '#contracts/ai_routing'
import AiRoutingTable from '#integrations/ai/ai_routing_table'
import AiSdkGateway from '#integrations/ai/ai_sdk_gateway'
import AiFunctionModelRepository from '#repositories/ai/ai_function_model_repository'
import AiModelRepository from '#repositories/ai/ai_model_repository'
import AiProviderRepository from '#repositories/ai/ai_provider_repository'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import AiAlertService from '#services/ai/ai_alert_service'
import UserSecretService from '#services/secrets/user_secret_service'
import AssistantToolRegistry from '#agent/tools/registry'
import { UpdateAssistantDocumentTool } from '#agent/tools/assistant_document_tool'
import { ProposeAssistantDocumentsTool } from '#agent/tools/welcome_tool'
import { LoadToolsTool, resolveLoadToolsDepsFromContainer } from '#agent/tools/load_tools'
import {
  ReactToMessageTool,
  resolveReactionToolDepsFromContainer,
} from '#agent/tools/reaction_tools'
import {
  ShowExpressionTool,
  resolveExpressionToolDepsFromContainer,
} from '#agent/tools/expression_tools'
import { TELEGRAM_ALLOWED_REACTIONS } from '#integrations/telegram/telegram_sender'
import { ForgetTool, resolveForgetToolDepsFromContainer } from '#agent/tools/forget_tool'
import {
  UpdateAssistantProfileTool,
  resolvePersonalizationToolDepsFromContainer,
} from '#agent/tools/personalization_tools'
import {
  FindVaultFilesTool,
  ReadVaultFileTool,
  SaveAttachmentToVaultTool,
  SendVaultFileTool,
  resolveVaultFileToolDepsFromContainer,
} from '#agent/tools/vault_file_tools'
import { createTaskTools, resolveTaskToolDepsFromContainer } from '#agent/tools/task_tools'
import {
  createReminderTools,
  resolveReminderToolDepsFromContainer,
} from '#agent/tools/reminder_tools'
import { createMonitorTools, resolveMonitorToolDepsFromContainer } from '#agent/tools/monitor_tools'
import {
  ControlComputerTool,
  OfferComputerWorkTool,
  OfferScreenControlTool,
  resolveConversationsFromContainer,
  resolveScreenControlSessionsFromContainer,
  StopScreenControlTool,
} from '#agent/tools/screen_control_tools'
import { WorkOnComputerTool } from '#agent/tools/computer_work_tools'
import { createSpaceTools, resolveSpaceToolDepsFromContainer } from '#agent/tools/spaces_tools'
import {
  createConnectionTools,
  resolveConnectionToolDepsFromContainer,
} from '#agent/tools/connection_tools'
import { createGmailTools, resolveGmailToolDepsFromContainer } from '#agent/tools/gmail_tools'
import { createDriveTools, resolveDriveToolDepsFromContainer } from '#agent/tools/drive_tools'
import { createNotionTools, resolveNotionToolDepsFromContainer } from '#agent/tools/notion_tools'
import {
  createFacebookTools,
  resolveFacebookToolDepsFromContainer,
} from '#agent/tools/facebook_tools'
import ConnectorCredentialsService from '#services/connections/connector_credentials_service'
import {
  createCalendarTools,
  resolveCalendarToolDepsFromContainer,
} from '#agent/tools/calendar_tools'

/**
 * Binds the {@link AiGateway} contract (AI-01, ARC-21) to the AI SDK
 * gateway. The exhaustion alert hook resolves `AiAlertService` lazily so
 * the gateway singleton never captures a service that itself depends on
 * the gateway (the catalog service does, for fetch-models).
 */
export default class AiServiceProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    // Tests write catalog rows straight to the database, so they keep no
    // copy in memory; the table has its own test.
    this.app.container.singleton(AiRouting, async (resolver) => {
      const redis = await resolver.make('redis')
      return new AiRoutingTable(
        new AiProviderRepository(),
        new AiModelRepository(),
        new AiFunctionModelRepository(),
        this.app.inTest ? null : redis.connection()
      )
    })
    this.app.container.singleton(AiGateway, async (resolver) => {
      return new AiSdkGateway(
        await resolver.make(AiRouting),
        new UsageRecordRepository(),
        undefined,
        async (alert) => {
          const alerts = await this.app.container.make(AiAlertService)
          await alerts.alertExhaustion(alert)
        },
        // K041 BYOK wiring (AI-05): the gateway asks the secrets store
        // for the caller's BYOK key per candidate provider, lazily, so
        // the gateway singleton never captures the secrets service and
        // the integrations layer never imports it (ARC-21/31).
        async ({ userId, providerId, providerHost }) => {
          const secrets = await this.app.container.make(UserSecretService)
          return secrets.resolveByokForProvider(userId, providerId, providerHost)
        },
        // EXT-15: per-attempt admission/completion, resolved from the
        // container so gate/recorder implementations bound by an
        // extension package apply (the default delegates to them).
        await resolver.make(UsageLifecycle),
        // EXT-16: credential-source, activation and response policy,
        // resolved from the container so an extension implementation
        // bound by a package applies (the standalone default keeps the
        // instance owner's choices).
        await resolver.make(ProviderPolicy)
      )
    })
    // The assistant tool registry (K039, AG-02): one process-wide
    // registry tool modules register into at composition time. K039
    // ships zero production tools — external-service tools land with
    // R38 and register here; tests swap in their own instance.
    this.app.container.singleton(AssistantToolRegistry, async () => {
      const registry = new AssistantToolRegistry()
      // K046: the production `forget` tool (FGT-02) — deps resolve
      // lazily from the container at call time, so registering it
      // here never pulls the erasure graph into provider boot.
      registry.register(new ForgetTool(resolveForgetToolDepsFromContainer))
      // K087: assistant personalization from chat (ACC-25) — non-sensitive
      // inline; deps resolve lazily from the container at call time.
      registry.register(new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer))
      registry.register(new UpdateAssistantDocumentTool())
      registry.register(new ProposeAssistantDocumentsTool())
      // K051 vault file tools: describe-to-find search + bounded read
      // (non-sensitive reads of the user's own files) and the
      // approval-gated save of a temp chat attachment into the vault.
      registry.register(new FindVaultFilesTool(resolveVaultFileToolDepsFromContainer))
      registry.register(new ReadVaultFileTool(resolveVaultFileToolDepsFromContainer))
      registry.register(new SaveAttachmentToVaultTool(resolveVaultFileToolDepsFromContainer))
      registry.register(new SendVaultFileTool(resolveVaultFileToolDepsFromContainer))
      // K052: goals + task planning tools (TSK-14/03/04/05/08/10/15) —
      // deps resolve lazily from the container at call time.
      for (const tool of createTaskTools(resolveTaskToolDepsFromContainer)) {
        registry.register(tool)
      }
      // K055: reminder tools (SCH-01/02/03) — deps resolve lazily
      // from the container at call time.
      for (const tool of createReminderTools(resolveReminderToolDepsFromContainer)) {
        registry.register(tool)
      }
      // K057: monitor tools (MON-01/03) — deps resolve lazily from
      // the container at call time.
      for (const tool of createMonitorTools(resolveMonitorToolDepsFromContainer)) {
        registry.register(tool)
      }
      // K070: space tools (SPC-01/02 chat paths) — organizing the
      // user's own data only, so non-sensitive inline; deps resolve
      // lazily from the container at call time.
      for (const tool of createSpaceTools(resolveSpaceToolDepsFromContainer)) {
        registry.register(tool)
      }
      // K114, K115: screen control. The session's own steps go through StepCheck.
      registry.register(new ControlComputerTool(resolveScreenControlSessionsFromContainer))
      registry.register(new StopScreenControlTool(resolveScreenControlSessionsFromContainer))
      registry.register(new OfferScreenControlTool(resolveConversationsFromContainer))
      registry.register(new WorkOnComputerTool(resolveScreenControlSessionsFromContainer))
      registry.register(new OfferComputerWorkTool(resolveConversationsFromContainer))
      // K062: connection tools (INT-06 chat half, INT-05 picking) —
      // deps resolve lazily from the container at call time.
      for (const tool of createConnectionTools(resolveConnectionToolDepsFromContainer)) {
        registry.register(tool)
      }
      // K063: Gmail tools (INT-30) — registered only while the
      // gmail connector is instance-enabled (INT-09 boot-time
      // unregister; tools also refuse at execute time after a
      // runtime disable). Deps resolve lazily at call time.
      const connectorCredentials = await this.app.container.make(ConnectorCredentialsService)
      // K063-R9a: fail closed — a settings read failure at boot
      // registers NO gmail tools (execute-time reads fail closed too).
      const gmailEnabled = await connectorCredentials.isEnabled('gmail').catch(() => false)
      for (const tool of createGmailTools(resolveGmailToolDepsFromContainer, gmailEnabled)) {
        registry.register(tool)
      }
      // K064: Calendar tools (INT-31) — same fail-closed boot gate
      // as Gmail (INT-09); the deterministic attendee classifier
      // lives on the tools themselves.
      const calendarEnabled = await connectorCredentials
        .isEnabled('google_calendar')
        .catch(() => false)
      for (const tool of createCalendarTools(
        resolveCalendarToolDepsFromContainer,
        calendarEnabled
      )) {
        registry.register(tool)
      }
      // K065: Google Drive tools (INT-34) — same INT-09 boot-time
      // unregister + fail-closed pattern as Gmail above.
      const driveEnabled = await connectorCredentials.isEnabled('google_drive').catch(() => false)
      for (const tool of createDriveTools(resolveDriveToolDepsFromContainer, driveEnabled)) {
        registry.register(tool)
      }
      // K067: Notion tools (INT-40) — same INT-09 boot-time
      // unregister + fail-closed pattern as Gmail above.
      const notionEnabled = await connectorCredentials.isEnabled('notion').catch(() => false)
      for (const tool of createNotionTools(resolveNotionToolDepsFromContainer, notionEnabled)) {
        registry.register(tool)
      }
      // K066: Facebook tools (INT-32) — same INT-09 boot-time
      // unregister + fail-closed pattern as Gmail/Drive above.
      const facebookEnabled = await connectorCredentials.isEnabled('facebook').catch(() => false)
      for (const tool of createFacebookTools(
        resolveFacebookToolDepsFromContainer,
        facebookEnabled
      )) {
        registry.register(tool)
      }
      // K085: assistant reactions (OVR-53) — offered only on turns whose
      // channel accepts bot reactions, with that channel's emoji list
      // (CH-07). A new channel adds its list here from its adapter.
      registry.register(
        new ReactToMessageTool(resolveReactionToolDepsFromContainer, {
          telegram: TELEGRAM_ALLOWED_REACTIONS,
        })
      )
      // ACC-36: the assistant picks its character's expression on the site.
      registry.register(new ShowExpressionTool(resolveExpressionToolDepsFromContainer))
      // K086: meta-tool that loads tool categories on demand (AG-19);
      // exempt from category assignment.
      registry.register(new LoadToolsTool(resolveLoadToolsDepsFromContainer))
      return registry
    })
  }
}
