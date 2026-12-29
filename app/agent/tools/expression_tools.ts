import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
} from '#contracts/assistant_tool'
import type { AssistantExpression } from '#contracts/live_updates'
import AssistantExpressionService from '#services/personalization/assistant_expression_service'

export const SHOW_EXPRESSION_TOOL_NAME = 'show_expression'

/**
 * The expressions the model may pick, by a name that says what the user
 * sees. `approval` is missing on purpose: only a real pending approval
 * shows the approval card.
 */
const CHOICES = {
  happy: 'happy',
  waving: 'greeting',
  sad: 'problem',
  celebrating_with_confetti: 'celebrating',
  sending_love: 'loving',
  scared_hiding_and_peeking: 'scared',
  listening: 'listening',
  thinking: 'thinking',
  searching: 'searching',
  working_on_laptop: 'coding',
  reading_a_book: 'reading',
  drinking_coffee: 'coffee',
  running: 'running',
  peeking_through_glass: 'peeking',
  knocking_on_glass: 'bored',
  yawning: 'yawning',
  sleeping: 'sleeping',
} as const satisfies Record<string, AssistantExpression>

type Choice = keyof typeof CHOICES

const choiceNames = Object.keys(CHOICES) as Choice[]

const showExpressionValidator = vine.create({
  expression: vine.enum(choiceNames),
  hold: vine.boolean().optional(),
})

export interface ExpressionToolDeps {
  expressions: AssistantExpressionService
}

export type ExpressionToolDepsResolver = () => Promise<ExpressionToolDeps>

export async function resolveExpressionToolDepsFromContainer(): Promise<ExpressionToolDeps> {
  return { expressions: await app.container.make(AssistantExpressionService) }
}

/**
 * Lets the assistant drive its own animated character on the site
 * (ACC-36). Non-sensitive and inline: it changes what the user's open
 * page shows for a moment and stores nothing. Offered on website chats
 * only, where the character is visible, and never to a user who is asked
 * before every tool call (APR-25).
 */
export class ShowExpressionTool implements AssistantTool {
  name = SHOW_EXPRESSION_TOOL_NAME
  description =
    'Change what your animated character beside this chat is doing. The user sees it at once.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      expression: {
        type: 'string',
        enum: choiceNames,
        description: 'What the character shows.',
      },
      hold: {
        type: 'boolean',
        description:
          "True only when the user asked for this expression: it stays until the user's next message. Otherwise it lasts a few seconds.",
      },
    },
    required: ['expression'],
    additionalProperties: false,
  }
  parametersValidator = showExpressionValidator

  constructor(private resolveDeps: ExpressionToolDepsResolver) {}

  isAvailable(turn: AssistantToolTurn): boolean {
    return turn.channel === null && turn.asksAlways !== true
  }

  promptHint(): string {
    return (
      `The user sees you as a small animated character beside this chat, and you control it with ` +
      `the ${SHOW_EXPRESSION_TOOL_NAME} tool. Call it once, before your reply, when the message ` +
      `carries a clear feeling or moment (a greeting, warm thanks, a joke, a success worth ` +
      `celebrating, sad or scary news, a hurry, a break), when you ` +
      `are asked for programming or long writing work (working_on_laptop), or when the user asks ` +
      `your character to do something (with hold set to true). Skip it for plain questions, and ` +
      `never mention the tool. Thinking and looking things up already show on their own.`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>) {
    const { expressions } = await this.resolveDeps()
    const choice = args.expression as Choice
    expressions.show({ userId: ctx.userId, via: 'channel' }, CHOICES[choice], args.hold === true)
    return { outcome: 'shown', note: 'Continue with your reply.' }
  }
}
