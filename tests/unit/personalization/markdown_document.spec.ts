import { test } from '@japa/runner'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type Block = { kind: string; text: string }
type InlinePart = { text: string; isBold: boolean; isItalic: boolean }

// The server's TypeScript project cannot import the screens' files statically.
const load = (file: string) => import(pathToFileURL(join(process.cwd(), 'inertia/lib', file)).href)
const { lineChanges } = (await load('line_changes.ts')) as {
  lineChanges: (before: string, after: string) => { line: string; change: string }[]
}
const { blocksToMarkdown, parseBlocks, parseInline } = (await load('markdown_document.ts')) as {
  blocksToMarkdown: (blocks: Block[]) => string
  parseBlocks: (markdown: string) => Block[]
  parseInline: (text: string) => InlinePart[]
}

const again = (markdown: string) => blocksToMarkdown(parseBlocks(markdown))

test.group('The documents editor (K131)', () => {
  test('a document comes back as it was, with what the editor does not know left as text', ({
    assert,
  }) => {
    const document = [
      '# من أنت',
      'أنت **سند**، رفيقي في *يومي*.\nسطر ملاصق.',
      '- قل الحقيقة\n- ابدأ بالنتيجة',
      '1. first\n2. second',
      '> quote | `code` [link](https://example.com)',
    ].join('\n\n')
    assert.equal(again(document), document)
    assert.equal(again('## A\ntext\n* one\n* two\n'), '## A\n\ntext\n\n- one\n- two')
    assert.deepEqual(
      parseInline('a **b *c*** 2 * 3').map(({ text, isBold, isItalic }) => [
        text,
        isBold,
        isItalic,
      ]),
      [
        ['a ', false, false],
        ['b ', true, false],
        ['c', true, true],
        [' 2 * 3', false, false],
      ]
    )
  })

  test('an older version shows what comes back and what goes', ({ assert }) => {
    assert.deepEqual(lineChanges('a\n\nb\n\nc', 'a\n\nx\n\nc\n\nd'), [
      { line: 'a', change: 'same' },
      { line: 'b', change: 'removed' },
      { line: 'x', change: 'added' },
      { line: 'c', change: 'same' },
      { line: 'd', change: 'added' },
    ])
  })
})
