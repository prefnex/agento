import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
} from '#contracts/assistant_tool'
import { distinctAllowedEmoji, matchAllowedEmoji } from '#contracts/channel_sender'
import MessageReactionService from '#services/conversations/message_reaction_service'

export const REACT_TO_MESSAGE_TOOL_NAME = 'react_to_message'

const FINAL_NOTE =
  'No reaction was added. Do not call this tool again this turn; continue your reply.'

const reactToMessageValidator = vine.create({
  emoji: vine.string().trim().minLength(1).maxLength(16),
  messageRef: vine.string().uuid().optional(),
})

export interface ReactionToolDeps {
  reactions: MessageReactionService
}

export type ReactionToolDepsResolver = () => Promise<ReactionToolDeps>

export async function resolveReactionToolDepsFromContainer(): Promise<ReactionToolDeps> {
  return { reactions: await app.container.make(MessageReactionService) }
}

/**
 * Assistant reaction tool (K085 / OVR-53, OVR-54, T305 AG-02):
 * non-sensitive and inline — marks a message in the user's own chat
 * without approval. Registered once in the tool registry; offered to
 * the model only on turns whose channel accepts bot reactions
 * (`channelReactions` maps a channel to the emoji it allows, CH-07),
 * with that channel's list in the description. Deps resolve lazily
 * from the container at call time, like the other tool modules.
 */
export class ReactToMessageTool implements AssistantTool {
  name = REACT_TO_MESSAGE_TOOL_NAME
  description =
    "React to a message in the user's chat with a single emoji instead of (or alongside) a text reply."
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      emoji: {
        type: 'string',
        description: 'One allowed emoji from the list in the tool description.',
      },
      messageRef: {
        type: 'string',
        description:
          "Optional UUID of the user's message to react to; defaults to the user's latest message.",
      },
    },
    required: ['emoji'],
    additionalProperties: false,
  }
  parametersValidator = reactToMessageValidator

  constructor(
    private resolveDeps: ReactionToolDepsResolver,
    private channelReactions: Readonly<Record<string, readonly string[]>>
  ) {}

  private allowedFor(channel: string | null | undefined): readonly string[] {
    return channel ? (this.channelReactions[channel] ?? []) : []
  }

  /** The channel's emoji as a closed choice, one spelling each. */
  private choicesFor(channel: string | null | undefined): string[] {
    return distinctAllowedEmoji(this.allowedFor(channel))
  }

  /**
   * The emoji parameter is an `enum` of the channel's allowed emoji, so
   * the model picks from a closed list instead of writing any emoji and
   * being refused (K085, measured: 👋 and ☀️ were refused by Telegram).
   */
  parametersSchemaFor(turn: AssistantToolTurn): Record<string, unknown> {
    return {
      ...this.parametersSchema,
      properties: {
        ...this.parametersSchema.properties,
        emoji: {
          type: 'string',
          enum: this.choicesFor(turn.channel),
          description: 'One emoji from this list only; anything else is refused.',
        },
      },
    }
  }

  isAvailable(turn: AssistantToolTurn): boolean {
    return this.allowedFor(turn.channel).length > 0
  }

  describeFor(turn: AssistantToolTurn): string {
    return (
      `${this.description} Call it on your own, without being asked, whenever the user's ` +
      `latest message carries a feeling or a moment: a greeting, thanks, praise, good or sad ` +
      `news, a joke, or a request you are starting on. At most one reaction per message; ` +
      `skip it for plain questions. Only these emoji work: ${this.choicesFor(turn.channel).join(' ')}`
    )
  }

  promptHint(turn: AssistantToolTurn): string {
    return (
      `On this chat you can react to the user's messages with an emoji through the ` +
      `${REACT_TO_MESSAGE_TOOL_NAME} tool, like a person would. Do it on your own whenever the ` +
      `user's latest message is a greeting, thanks, praise, good or sad news, a joke, or a ` +
      `request you are starting on, choosing the best fit from the allowed list only (others such as 👋 or ☀️ are ` +
      `refused), and still reply in text when a reply is needed. At most one reaction per ` +
      `message. Allowed emoji: ${this.choicesFor(turn.channel).join(' ')}`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>) {
    const emoji = typeof args.emoji === 'string' ? args.emoji : ''
    const messageRef = typeof args.messageRef === 'string' ? args.messageRef : null
    const allowed = matchAllowedEmoji(this.allowedFor(ctx.channel), emoji)
    if (!allowed) {
      // Final: no retry loop (owner, 2026-12-21). The model is told to
      // carry on with its reply instead of trying another emoji.
      return { outcome: 'not_allowed', note: FINAL_NOTE }
    }
    const { reactions } = await this.resolveDeps()
    const actor = { userId: ctx.userId, via: 'channel' as const }
    let result = await reactions.reactAsAssistant(actor, ctx.conversationId, messageRef, allowed)
    // A message id the model made up falls back to the user's latest
    // message, the one the turn is answering.
    if (result.outcome === 'not_found' && messageRef) {
      result = await reactions.reactAsAssistant(actor, ctx.conversationId, null, allowed)
    }
    if (result.outcome === 'reacted') {
      return { outcome: 'reacted', emoji: allowed }
    }
    return { outcome: result.outcome, note: FINAL_NOTE }
  }
}
