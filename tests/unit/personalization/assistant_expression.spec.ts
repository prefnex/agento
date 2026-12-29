import { test } from '@japa/runner'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import AssistantToolRegistry from '#agent/tools/registry'
import { SHOW_EXPRESSION_TOOL_NAME, ShowExpressionTool } from '#agent/tools/expression_tools'
import { ASSISTANT_EXPRESSIONS } from '#contracts/live_updates'
import AssistantExpressionService, {
  expressionForTool,
} from '#services/personalization/assistant_expression_service'

type Timed = { expression: string; at: number }

type CharacterSignals = {
  paused: boolean
  approvalWaiting: boolean
  activity: Timed | null
  chosen: (Timed & { hold: boolean }) | null
  turnEndedAt: number
  reply: { kind: string; at: number } | null
  typedAt: number
  greetedAt: number
  pokedAt: number
  usedAt: number
}

type ExpressionModule = {
  resolveExpression: (signals: CharacterSignals, now: number) => string
  quietExpression: (quietMs: number) => string
  replyKind: (draft: string) => string
}

const NOW = 1_000_000_000
const NEVER = Number.NEGATIVE_INFINITY

function signals(patch: Partial<CharacterSignals> = {}): CharacterSignals {
  return {
    paused: false,
    approvalWaiting: false,
    activity: null,
    chosen: null,
    turnEndedAt: NEVER,
    reply: null,
    typedAt: NEVER,
    greetedAt: NEVER,
    pokedAt: NEVER,
    usedAt: NOW,
    ...patch,
  }
}

async function rules(): Promise<ExpressionModule> {
  const url = pathToFileURL(join(process.cwd(), 'inertia/lib/assistant_expression.ts')).href
  return (await import(url)) as ExpressionModule
}

test.group('Assistant character expressions (ACC-36)', () => {
  test('picks the most important signal', async ({ assert }) => {
    const { resolveExpression } = await rules()
    const show = (patch: Partial<CharacterSignals>) => resolveExpression(signals(patch), NOW)
    const thinking = { expression: 'thinking', at: NOW - 3_000 } as const
    const happy = { expression: 'happy', at: NOW - 1_000, hold: false } as const

    assert.equal(show({}), 'idle')
    assert.equal(show({ paused: true, typedAt: NOW, activity: thinking }), 'sleeping')
    assert.equal(show({ typedAt: NOW - 1_000 }), 'listening')
    assert.equal(show({ activity: thinking, typedAt: NOW }), 'thinking')
    // The assistant's own pick beats what the turn started with, and a
    // tool that starts later beats the pick.
    assert.equal(show({ activity: thinking, chosen: happy }), 'happy')
    assert.equal(
      show({ activity: { expression: 'searching', at: NOW }, chosen: happy }),
      'searching'
    )
    assert.equal(show({ activity: thinking, reply: { kind: 'talking', at: NOW } }), 'talking')
    assert.equal(show({ approvalWaiting: true }), 'approval')
    assert.equal(show({ activity: { expression: 'problem', at: NOW - 1_000 } }), 'problem')
    assert.equal(show({ activity: { expression: 'problem', at: NOW - 60_000 } }), 'idle')
    // A turn whose end never arrived does not keep him thinking forever.
    assert.equal(show({ activity: { expression: 'thinking', at: NOW - 120_000 } }), 'idle')
  })

  test('a held pick stays, a passing one ends after the turn', async ({ assert }) => {
    const { resolveExpression } = await rules()
    const at = NOW - 60_000
    const pick = (hold: boolean) =>
      resolveExpression(
        signals({ chosen: { expression: 'sleeping', at, hold }, turnEndedAt: at }),
        NOW
      )
    assert.equal(pick(true), 'sleeping')
    assert.equal(pick(false), 'idle')
  })

  test('a quiet chat makes him peek, knock, drink coffee, read, yawn, then sleep', async ({
    assert,
  }) => {
    const { quietExpression } = await rules()
    const at = [10, 48, 95, 150, 165, 225, 295, 400].map((seconds) =>
      quietExpression(seconds * 1000)
    )
    assert.deepEqual(at, [
      'idle',
      'peeking',
      'bored',
      'idle',
      'coffee',
      'reading',
      'yawning',
      'sleeping',
    ])
  })

  test('an open code block in the reply is programming work', async ({ assert }) => {
    const { replyKind } = await rules()
    assert.equal(replyKind('Sure:\n```ts\nconst a'), 'coding')
    assert.equal(replyKind('Sure:\n```ts\nconst a = 1\n```\nDone'), 'talking')
  })

  test('tools map to searching, working, or nothing', ({ assert }) => {
    assert.equal(expressionForTool('gmail_search'), 'searching')
    assert.equal(expressionForTool('list_reminders'), 'searching')
    assert.equal(expressionForTool('create_reminder'), 'coding')
    assert.isNull(expressionForTool('react_to_message'))
    assert.isNull(expressionForTool(SHOW_EXPRESSION_TOOL_NAME))
  })
})

test.group('show_expression tool (ACC-36)', () => {
  function setup() {
    const sent: unknown[] = []
    const service = new AssistantExpressionService({
      assistantExpression: (userId: string, update: unknown) => sent.push({ userId, update }),
    } as never)
    return { sent, tool: new ShowExpressionTool(async () => ({ expressions: service })) }
  }

  test('is offered on website chats only, and never to a user asked before every tool', ({
    assert,
  }) => {
    const registry = new AssistantToolRegistry()
    registry.register(setup().tool)
    const offered = (turn: { channel: string | null; asksAlways?: boolean }) =>
      registry.definitions(turn).some((tool) => tool.name === SHOW_EXPRESSION_TOOL_NAME) &&
      registry.promptHints(turn).length === 1
    assert.isTrue(offered({ channel: null }))
    assert.isFalse(offered({ channel: 'telegram' }))
    assert.isFalse(offered({ channel: null, asksAlways: true }))
  })

  test('shows the picked expression to the owner, and refuses unknown ones', async ({ assert }) => {
    const { sent, tool } = setup()
    const args = await tool.parametersValidator.validate({ expression: 'sleeping', hold: true })
    await tool.execute(
      {
        userId: 'u1',
        conversationId: 'c1',
        taskId: 't1',
        signal: new AbortController().signal,
        channel: null,
      },
      args
    )
    assert.deepEqual(sent, [
      { userId: 'u1', update: { source: 'assistant', expression: 'sleeping', hold: true } },
    ])
    assert.include(ASSISTANT_EXPRESSIONS, 'sleeping')
    await assert.rejects(() => tool.parametersValidator.validate({ expression: 'approval' }))
  })
})
