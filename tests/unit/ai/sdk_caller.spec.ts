import { test } from '@japa/runner'
import { splitSystemMessages } from '#integrations/ai/sdk_caller'

test.group('AI SDK caller message split (K037 R1)', () => {
  test('system + user mix: system goes to instructions, rest pass through', ({ assert }) => {
    const split = splitSystemMessages([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
    ])

    assert.equal(split.instructions, 'Be brief.')
    assert.deepEqual(split.messages, [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
    ])
  })

  test('multiple system messages join with a blank line in order', ({ assert }) => {
    const split = splitSystemMessages([
      { role: 'system', content: 'First rule.' },
      { role: 'user', content: 'Question' },
      { role: 'system', content: 'Second rule.' },
    ])

    assert.equal(split.instructions, 'First rule.\n\nSecond rule.')
    assert.deepEqual(split.messages, [{ role: 'user', content: 'Question' }])
  })

  test('system-only prompt yields instructions and no messages', ({ assert }) => {
    const split = splitSystemMessages([{ role: 'system', content: 'Only this.' }])

    assert.equal(split.instructions, 'Only this.')
    assert.deepEqual(split.messages, [])
  })

  test('no-system prompt passes through untouched', ({ assert }) => {
    const input = [
      { role: 'user' as const, content: 'Hello' },
      { role: 'assistant' as const, content: 'Hi' },
    ]
    const split = splitSystemMessages(input)

    assert.isUndefined(split.instructions)
    assert.deepEqual(split.messages, input)
  })
})
