import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from '@japa/runner'

/** By file URL, as the server's type check does not take the site's files in. */
const load = (file: string) => import(pathToFileURL(join(process.cwd(), 'inertia/lib', file)).href)
const { chatItems } = await load('chat_feed.ts')
const { sideOf } = await load('text_side.ts')

const message = (id: string, over: object = {}) => ({
  id,
  role: 'user',
  content: null as string | null,
  createdAt: '2027-01-02T10:00:00.000Z',
  card: null,
  attachment: { isImage: true },
  replyTo: null,
  reactions: [],
  ...over,
})

test.group('What the chat puts together (ACC-51)', () => {
  test('pictures sent together are one item, up to the one with the words', ({ assert }) => {
    const items = chatItems(
      [
        message('1'),
        message('2'),
        message('3', { content: 'أيهم أفضل؟' }),
        message('4'),
        message('5', { createdAt: '2027-01-02T10:05:00.000Z' }),
        message('6', { role: 'assistant', attachment: null, content: 'الثانية.' }),
      ],
      ({ attachment }: { attachment: object | null }) => attachment !== null
    )
    assert.deepEqual(
      items.map((item: { id: string }[]) => item.map(({ id }) => id).join('')),
      ['123', '4', '5', '6']
    )
  })

  test('a line is written from the side of most of its words', ({ assert }) => {
    const line = (value: string) => ({
      type: 'element',
      tagName: 'p',
      children: [{ type: 'text', value }],
    })
    assert.equal(sideOf(line('night.png مدينة ليلية وقمر فوق البيوت')), 'rtl')
    assert.equal(sideOf(line('The word قمر means moon')), 'ltr')
    assert.equal(sideOf(line('12 + 3')), 'auto')
  })
})
