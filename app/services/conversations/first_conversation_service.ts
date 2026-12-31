import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import UserRecipientService from '#services/account/user_recipient_service'
import type { Actor } from '#services/actor'
import ConversationService from '#services/conversations/conversation_service'
import WebChatService from '#services/conversations/web_chat_service'
import type { WelcomeChoice } from '#services/personalization/welcome'
import WelcomeService from '#services/personalization/welcome_service'

/** What the user chose in the welcome, done in their main conversation (ACC-47). */
@inject()
export default class FirstConversationService {
  constructor(
    private conversations: ConversationService,
    private webChat: WebChatService,
    private welcome: WelcomeService,
    private recipients: UserRecipientService
  ) {}

  async begin(actor: Actor, choice: WelcomeChoice): Promise<void> {
    if (choice === 'work') {
      await this.welcome.skip(actor)
      return
    }
    const { id } = await this.conversations.getOrProvisionMain(actor.userId)
    // Before the welcome closes: a message that can't be sent must not cost the user the choice.
    await this.webChat.assertCanWrite(actor, id)
    if (choice === 'about') {
      await this.welcome.skip(actor)
    } else {
      await this.welcome.start(actor, id)
    }
    // In a voice conversation the user speaks first.
    if (choice === 'voice') return
    const recipient = await this.recipients.findRecipientById(actor.userId)
    const text = i18nManager
      .locale(recipient?.locale ?? 'en')
      .t(`common.assistant.welcome.${choice}`)
    await this.webChat.sendText(actor, id, text)
  }
}
