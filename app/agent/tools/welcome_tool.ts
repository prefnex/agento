import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
} from '#contracts/assistant_tool'
import ConversationService from '#services/conversations/conversation_service'
import WelcomeService from '#services/personalization/welcome_service'

export const PROPOSE_ASSISTANT_DOCUMENTS_TOOL_NAME = 'propose_assistant_documents'

/** Short enough to read on one card before saying yes. */
const MAX_PROPOSED_LENGTH = 2000

export interface WelcomeToolDeps {
  welcome: Pick<WelcomeService, 'propose'>
  conversations: Pick<ConversationService, 'appendMessage'>
}

/** Production deps resolved lazily from the container at call time. */
async function resolveDepsFromContainer(): Promise<WelcomeToolDeps> {
  return {
    welcome: await app.container.make(WelcomeService),
    conversations: await app.container.make(ConversationService),
  }
}

/** Shows the first SOUL and STYLE to the user, who is the one that saves them (ACC-47). */
export class ProposeAssistantDocumentsTool implements AssistantTool {
  name = PROPOSE_ASSISTANT_DOCUMENTS_TOOL_NAME
  category = 'personalization' as const
  summary = 'Show the user the first SOUL and STYLE documents'
  description =
    'Shows the user a card with the first SOUL.md and STYLE.md, written from what they told you. Nothing is saved until they press save on the card. Call it again with the whole new texts when they want a change.'
  sensitive = false
  neverAsks = true
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      soul: {
        type: 'string',
        minLength: 1,
        maxLength: MAX_PROPOSED_LENGTH,
        description:
          "SOUL.md: who you are to this user, and the principles you keep. In the user's own language, addressed to you in the second person. One sentence, then a short Markdown list.",
      },
      style: {
        type: 'string',
        minLength: 1,
        maxLength: MAX_PROPOSED_LENGTH,
        description:
          "STYLE.md: dialect, tone, length of replies, and when to joke, and nothing SOUL.md already says. In the user's own language, addressed to you. One sentence, then a short Markdown list.",
      },
    },
    required: ['soul', 'style'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    soul: vine.string().trim().minLength(1).maxLength(MAX_PROPOSED_LENGTH),
    style: vine.string().trim().minLength(1).maxLength(MAX_PROPOSED_LENGTH),
  })

  constructor(private resolveDeps: () => Promise<WelcomeToolDeps> = resolveDepsFromContainer) {}

  isAvailable(turn: AssistantToolTurn): boolean {
    return turn.isWelcome === true
  }

  promptHint(): string {
    return `${this.name} is the only way to write SOUL.md and STYLE.md in this conversation.`
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { welcome, conversations } = await this.resolveDeps()
    const { userId, conversationId } = ctx
    const draftId = await welcome.propose(userId, conversationId, {
      soul: args.soul as string,
      style: args.style as string,
    })
    if (!draftId) {
      return { outcome: 'not_shown', reason: 'the_welcome_is_over' }
    }
    await conversations.appendMessage(
      { userId, via: 'channel' },
      {
        conversationId,
        role: 'assistant',
        inputType: 'text',
        content: null,
        card: { type: 'welcome_draft', id: draftId },
      }
    )
    return {
      outcome: 'shown',
      note: 'Say in one short sentence that this is what you understood, and that they can save it, edit it, or tell you what to change. Do not repeat the texts, and do not say they are saved.',
    }
  }
}
