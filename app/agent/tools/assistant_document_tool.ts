import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import {
  LOAD_TOOLS_TOOL_NAME,
  type AssistantTool,
  type AssistantToolContext,
  type AssistantToolTurn,
} from '#contracts/assistant_tool'
import { UPDATE_ASSISTANT_PROFILE_TOOL_NAME } from '#agent/tools/personalization_tools'
import AssistantDocumentNotAllowedException from '#exceptions/personalization/assistant_document_not_allowed_exception'
import ConversationService from '#services/conversations/conversation_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import type { AssistantDocumentKind } from '#services/personalization/assistant_document_kinds'
import { MAX_ASSISTANT_DOCUMENT_LENGTH } from '#validators/personalization/assistant_validators'

export const UPDATE_ASSISTANT_DOCUMENT_TOOL_NAME = 'update_assistant_document'

/** Tools that bring nothing from outside into the turn. */
const BRINGS_NOTHING_IN = new Set([
  LOAD_TOOLS_TOOL_NAME,
  UPDATE_ASSISTANT_PROFILE_TOOL_NAME,
  UPDATE_ASSISTANT_DOCUMENT_TOOL_NAME,
  'react_to_message',
])

export interface AssistantDocumentToolDeps {
  documents: Pick<AssistantDocumentService, 'save'>
  conversations: Pick<ConversationService, 'toolsUsedInTurn'>
}

/** Production deps resolved lazily from the container at call time. */
export async function resolveAssistantDocumentToolDepsFromContainer(): Promise<AssistantDocumentToolDeps> {
  return {
    documents: await app.container.make(AssistantDocumentService),
    conversations: await app.container.make(ConversationService),
  }
}

/** The assistant changes its own SOUL or STYLE (ACC-46). */
export class UpdateAssistantDocumentTool implements AssistantTool {
  name = UPDATE_ASSISTANT_DOCUMENT_TOOL_NAME
  category = 'personalization' as const
  summary = "Change the assistant's own SOUL or STYLE document"
  description =
    'Replaces SOUL.md or STYLE.md, which are in your instructions, with a new text. The user sees it, and can bring the old one back.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      document: { type: 'string', enum: ['soul', 'style'] },
      content: {
        type: 'string',
        minLength: 1,
        maxLength: MAX_ASSISTANT_DOCUMENT_LENGTH,
        description:
          'The whole new text in Markdown, without the file name. Keep every line that the change does not touch.',
      },
      change: {
        type: 'string',
        minLength: 1,
        maxLength: 300,
        description: "What changed, in one short sentence in the user's language.",
      },
    },
    required: ['document', 'content', 'change'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    document: vine.enum(['soul', 'style'] as const),
    content: vine.string().trim().minLength(1).maxLength(MAX_ASSISTANT_DOCUMENT_LENGTH),
    change: vine.string().trim().minLength(1).maxLength(300),
  })

  constructor(
    private resolveDeps: () => Promise<AssistantDocumentToolDeps> = resolveAssistantDocumentToolDepsFromContainer
  ) {}

  /** Not in the welcome, where the user sees the first documents before they are saved (ACC-47). */
  isAvailable(turn: AssistantToolTurn): boolean {
    return !turn.isWelcome
  }

  /** Always offered otherwise: it is how the assistant grows into its character. */
  promptHint(): string {
    return (
      `SOUL.md and STYLE.md are yours to improve with ${this.name}. When the user asks you to ` +
      `be or speak in another way, or shows you a lasting preference about it, change the ` +
      `document it belongs to, and tell them in one sentence what you changed. A wish for this ` +
      `one reply only is not a change. What you learn about the user is memory, not one of these.`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { documents, conversations } = await this.resolveDeps()
    // What an email, a page or a file says must never reach these documents,
    // and a rule in the prompt alone can't promise that.
    const used = await conversations.toolsUsedInTurn(ctx.userId, ctx.taskId)
    if (ctx.attachmentMessageIds?.length || used.some((name) => !BRINGS_NOTHING_IN.has(name))) {
      return {
        outcome: 'rejected',
        reason:
          'Content from outside was read in this turn, so the documents stay as they are. If the user wants the change, ask them to say it in a new message.',
      }
    }
    try {
      await documents.save(
        { userId: ctx.userId, via: 'channel' },
        args.document as AssistantDocumentKind,
        { content: args.content as string },
        'assistant'
      )
    } catch (error) {
      if (error instanceof AssistantDocumentNotAllowedException) {
        return { outcome: 'rejected', reason: error.message }
      }
      throw error
    }
    return {
      outcome: 'updated',
      tellTheUser: args.change,
      note: 'It is in effect from the next message. The user can bring the old text back.',
    }
  }
}
