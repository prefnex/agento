import type { ApplicationService } from '@adonisjs/core/types'
import { isVoiceOrigin } from '#config/api'
import { ApiStateStore } from '#contracts/api_state_store'
import VoiceSocketServer from '#integrations/voice/voice_socket_server'
import DeviceService from '#services/account/device_service'
import UserRecipientService from '#services/account/user_recipient_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import WebChatService from '#services/conversations/web_chat_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import PersonalizationService from '#services/personalization/personalization_service'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import VoiceSettingsService from '#services/settings/voice_settings_service'
import SpokenToolsService from '#services/conversations/spoken_tools_service'
import VoiceConversationService from '#services/voice/voice_conversation_service'

/** Live voice conversations of the web process (T308). */
export default class VoiceProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    // One instance: it knows which conversations are open.
    this.app.container.singleton(
      VoiceConversationService,
      async (resolver) =>
        new VoiceConversationService(
          await resolver.make(RealtimeVoiceService),
          await resolver.make(WebChatService),
          await resolver.make(ApiStateStore),
          await resolver.make(DeviceService),
          await resolver.make(UserRecipientService),
          await resolver.make(PersonalizationService),
          await resolver.make(PromptAssembler),
          await resolver.make(AssistantDocumentService),
          await resolver.make(VoiceSettingsService),
          await resolver.make(SpokenToolsService)
        )
    )
  }

  async ready(): Promise<void> {
    if (this.app.getEnvironment() !== 'web') return
    const server = await this.app.container.make('server')
    const http = server.getNodeServer()
    if (!http) return

    const conversations = await this.app.container.make(VoiceConversationService)
    const sockets = new VoiceSocketServer({
      allowsOrigin: isVoiceOrigin,
      connect: (ticket, link) => conversations.connect(ticket, link),
    })
    sockets.attach(http)
    // Before the HTTP server's own hook, which waits for every connection.
    this.app.terminating(async () => {
      await conversations.endAll()
      sockets.close()
    })
  }
}
