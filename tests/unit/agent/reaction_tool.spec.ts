import { test } from '@japa/runner'
import AssistantToolRegistry from '#agent/tools/registry'
import { ReactToMessageTool, REACT_TO_MESSAGE_TOOL_NAME } from '#agent/tools/reaction_tools'
import type MessageReactionService from '#services/conversations/message_reaction_service'
import { distinctAllowedEmoji, matchAllowedEmoji } from '#contracts/channel_sender'

/**
 * K085: the reaction tool reaches the model only on a channel that
 * accepts bot reactions, with that channel's emoji in its description,
 * and never acts on an emoji outside the channel's list.
 */
function setup(outcomes: Array<'reacted' | 'not_found'> = []) {
  const calls: Array<{ conversationId: string; messageId: string | null; emoji: string }> = []
  const reactions = {
    async reactAsAssistant(
      _actor: unknown,
      conversationId: string,
      messageId: string | null,
      emoji: string
    ) {
      calls.push({ conversationId, messageId, emoji })
      return { outcome: outcomes.shift() ?? ('reacted' as const) }
    },
  } as unknown as MessageReactionService
  const tool = new ReactToMessageTool(async () => ({ reactions }), { telegram: ['👍', '❤'] })
  const registry = new AssistantToolRegistry()
  registry.register(tool)
  return { tool, registry, calls }
}

function ctx(channel: string | null) {
  return {
    userId: 'u1',
    conversationId: 'c1',
    taskId: 't1',
    signal: new AbortController().signal,
    channel,
  }
}

test.group('K085 react_to_message registration', () => {
  test('offered on a Telegram turn with the channel emoji list', ({ assert }) => {
    const { registry } = setup()
    const defs = registry.definitions({ channel: 'telegram' })
    const def = defs.find((entry) => entry.name === REACT_TO_MESSAGE_TOOL_NAME)
    assert.exists(def)
    assert.include(def!.description, '👍 ❤')
  })

  test('not offered on a dashboard turn, an unknown channel, or without a turn', ({ assert }) => {
    const { registry } = setup()
    for (const defs of [
      registry.definitions({ channel: null }),
      registry.definitions({ channel: 'whatsapp' }),
      registry.definitions(),
    ]) {
      assert.notExists(defs.find((entry) => entry.name === REACT_TO_MESSAGE_TOOL_NAME))
    }
  })

  test('is listed before tools registered earlier', ({ assert }) => {
    const reactions = {} as unknown as MessageReactionService
    const registry = new AssistantToolRegistry()
    registry.register({
      name: 'create_reminder',
      category: 'reminders',
      description: 'other',
      sensitive: false,
      execution: 'inline',
      parametersSchema: { type: 'object' },
      parametersValidator: undefined as never,
      async execute() {
        return {}
      },
    } as never)
    registry.register(new ReactToMessageTool(async () => ({ reactions }), { telegram: ['👍'] }))
    const names = registry.definitions({ channel: 'telegram' }).map((entry) => entry.name)
    assert.deepEqual(names, [REACT_TO_MESSAGE_TOOL_NAME, 'create_reminder'])
  })

  test('adds a system-prompt hint only where the tool is offered', ({ assert }) => {
    const { registry } = setup()
    const hints = registry.promptHints({ channel: 'telegram' })
    assert.lengthOf(hints, 1)
    assert.include(hints[0], REACT_TO_MESSAGE_TOOL_NAME)
    assert.include(hints[0], '👍 ❤')
    assert.deepEqual(registry.promptHints({ channel: null }), [])
    assert.deepEqual(registry.promptHints({ channel: 'whatsapp' }), [])
  })

  test('reacts to the latest user message by default on the turn channel', async ({ assert }) => {
    const { tool, calls } = setup()
    const result = await tool.execute(ctx('telegram'), { emoji: '👍' })
    assert.deepEqual(result, { outcome: 'reacted', emoji: '👍' })
    assert.deepEqual(calls, [{ conversationId: 'c1', messageId: null, emoji: '👍' }])
  })

  test('refuses an emoji outside the channel list, or a turn with no channel', async ({
    assert,
  }) => {
    const { tool, calls } = setup()
    for (const result of [
      await tool.execute(ctx('telegram'), { emoji: '👋' }),
      await tool.execute(ctx(null), { emoji: '👍' }),
    ]) {
      assert.equal(result.outcome, 'not_allowed')
      // Final, no retry loop: the model is told not to call again.
      assert.include(String((result as { note?: string }).note), 'Do not call this tool again')
    }
    assert.lengthOf(calls, 0)
  })

  test('offers the emoji as a closed enum of the channel list', ({ assert }) => {
    const { registry } = setup()
    const def = registry
      .definitions({ channel: 'telegram' })
      .find((entry) => entry.name === REACT_TO_MESSAGE_TOOL_NAME)!
    const props = def.parametersSchema.properties as Record<string, { enum?: string[] }>
    assert.deepEqual(props.emoji.enum, ['👍', '❤'])
  })

  test('accepts an emoji written with U+FE0F and sends the list spelling', async ({ assert }) => {
    const { tool, calls } = setup()
    const result = await tool.execute(ctx('telegram'), { emoji: '❤\uFE0F' })
    assert.deepEqual(result, { outcome: 'reacted', emoji: '❤' })
    assert.equal(calls[0].emoji, '❤')
  })

  test('a made-up message id falls back to the latest user message', async ({ assert }) => {
    const { tool, calls } = setup(['not_found', 'reacted'])
    const ref = '0190b0c2-5f1d-7ea3-8bb0-1f7a0b0c2e3b'
    const result = await tool.execute(ctx('telegram'), { emoji: '👍', messageRef: ref })
    assert.deepEqual(result, { outcome: 'reacted', emoji: '👍' })
    assert.deepEqual(
      calls.map((call) => call.messageId),
      [ref, null]
    )
  })
})

test.group('K085 emoji matching', () => {
  test('matches with or without U+FE0F and rejects others', ({ assert }) => {
    const list = ['✍', '❤', '❤\uFE0F', '👍']
    assert.equal(matchAllowedEmoji(list, '✍\uFE0F'), '✍')
    assert.equal(matchAllowedEmoji(list, '👍'), '👍')
    assert.isNull(matchAllowedEmoji(list, '👋'))
    assert.isNull(matchAllowedEmoji(list, ''))
    assert.deepEqual(distinctAllowedEmoji(list), ['✍', '❤', '👍'])
  })
})
