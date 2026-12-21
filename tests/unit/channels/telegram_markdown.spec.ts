import { test } from '@japa/runner'
import { markdownToTelegramHtml } from '#integrations/telegram/telegram_markdown'

test.group('Telegram Markdown converter (K088, MDR-04)', () => {
  test('converts bold, italic, and nested emphasis', ({ assert }) => {
    assert.equal(
      markdownToTelegramHtml('**bold** and __also bold__'),
      '<b>bold</b> and <b>also bold</b>'
    )
    assert.equal(
      markdownToTelegramHtml('*italic* and _also italic_'),
      '<i>italic</i> and <i>also italic</i>'
    )
    assert.equal(
      markdownToTelegramHtml('**bold with *italic* inside**'),
      '<b>bold with <i>italic</i> inside</b>'
    )
    assert.equal(markdownToTelegramHtml('***both***'), '<b><i>both</i></b>')
    assert.equal(markdownToTelegramHtml('**hello *world***'), '<b>hello <i>world</i></b>')
  })

  test('does not mangle snake_case identifiers or spaced multiplication', ({ assert }) => {
    assert.equal(
      markdownToTelegramHtml('Check user_id and created_at'),
      'Check user_id and created_at'
    )
    assert.equal(markdownToTelegramHtml('2 * 3 = 6 and 4 * 5 = 20'), '2 * 3 = 6 and 4 * 5 = 20')
  })

  test('escapes raw HTML tags and ampersands before conversion', ({ assert }) => {
    assert.equal(
      markdownToTelegramHtml('<script>alert(1)</script> & <b>raw</b> 1 < 2 > 0'),
      '&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;raw&lt;/b&gt; 1 &lt; 2 &gt; 0'
    )
  })

  test('converts inline code and leaves markers inside code spans untouched', ({ assert }) => {
    assert.equal(markdownToTelegramHtml('Run `npm test` now'), 'Run <code>npm test</code> now')
    assert.equal(
      markdownToTelegramHtml('`**not bold** *not italic* [x](https://a.test) <b>&</b>`'),
      '<code>**not bold** *not italic* [x](https://a.test) &lt;b&gt;&amp;&lt;/b&gt;</code>'
    )
  })

  test('converts fenced code blocks to <pre> with escape-only contents', ({ assert }) => {
    const input = [
      'Before **bold**',
      '```ts',
      'const ok = a < b && b > c',
      'const label = "**literal** _literal_"',
      '```',
      'After *italic*',
    ].join('\n')

    assert.equal(
      markdownToTelegramHtml(input),
      [
        'Before <b>bold</b>',
        '<pre>const ok = a &lt; b &amp;&amp; b &gt; c\nconst label = "**literal** _literal_"</pre>',
        'After <i>italic</i>',
      ].join('\n')
    )
  })

  test('converts lists and headings while keeping line structure', ({ assert }) => {
    const input = [
      '# Main Heading',
      '## Sub **Bold** and `code`',
      '- **First** item',
      '* *Second* item',
      '  - Nested `item`',
      '1. Ordered **step**',
    ].join('\n')

    assert.equal(
      markdownToTelegramHtml(input),
      [
        '<b>Main Heading</b>',
        '<b>Sub Bold and <code>code</code></b>',
        '• <b>First</b> item',
        '• <i>Second</i> item',
        '  • Nested <code>item</code>',
        '1. Ordered <b>step</b>',
      ].join('\n')
    )
  })

  test('allowlists http, https, and mailto links and keeps other protocols literal', ({
    assert,
  }) => {
    assert.equal(
      markdownToTelegramHtml('[ok](https://example.test/a?x=1&y=2)'),
      '<a href="https://example.test/a?x=1&amp;y=2">ok</a>'
    )
    assert.equal(
      markdownToTelegramHtml('[plain](http://example.test)'),
      '<a href="http://example.test">plain</a>'
    )
    assert.equal(
      markdownToTelegramHtml('[email](mailto:hi@example.test)'),
      '<a href="mailto:hi@example.test">email</a>'
    )
    assert.equal(markdownToTelegramHtml('[bad](javascript:alert(1))'), '[bad](javascript:alert(1))')
    assert.equal(
      markdownToTelegramHtml('[bad](data:text/html,<script>x</script>)'),
      '[bad](data:text/html,&lt;script&gt;x&lt;/script&gt;)'
    )
    assert.equal(markdownToTelegramHtml('[bad](vbscript:msgbox(1))'), '[bad](vbscript:msgbox(1))')
    assert.equal(markdownToTelegramHtml('[bad](file:///etc/passwd)'), '[bad](file:///etc/passwd)')
    assert.equal(markdownToTelegramHtml('[rel](/settings)'), '[rel](/settings)')
  })

  test('keeps unclosed markers literal for mid-stream partial text with no broken tags', ({
    assert,
  }) => {
    assert.equal(markdownToTelegramHtml('Working on **partial bold'), 'Working on **partial bold')
    assert.equal(markdownToTelegramHtml('Working on *partial italic'), 'Working on *partial italic')
    assert.equal(markdownToTelegramHtml('Working on `partial code'), 'Working on `partial code')
    assert.equal(
      markdownToTelegramHtml('Working on [partial](https://example.test'),
      'Working on [partial](https://example.test'
    )
    assert.equal(markdownToTelegramHtml('```ts\nconst x = 1 < 2'), '```ts\nconst x = 1 &lt; 2')
  })

  test('K088-R1: converts multi-line bold, italic, code spans, and link text', ({ assert }) => {
    assert.equal(markdownToTelegramHtml('**first\nsecond**'), '<b>first\nsecond</b>')
    assert.equal(markdownToTelegramHtml('*first\nsecond*'), '<i>first\nsecond</i>')
    assert.equal(
      markdownToTelegramHtml('Run `const a = 1\nconst b = **2**` now'),
      'Run <code>const a = 1\nconst b = **2**</code> now'
    )
    assert.equal(
      markdownToTelegramHtml('[first line\nsecond line](https://example.test/path)'),
      '<a href="https://example.test/path">first line\nsecond line</a>'
    )
    assert.equal(
      markdownToTelegramHtml('- **wrapped\n  item**\n- *next*'),
      '• <b>wrapped\n  item</b>\n• <i>next</i>'
    )
  })

  test('K088-R1: accepts optional quoted link titles, validates URL allowlist, and drops title', ({
    assert,
  }) => {
    assert.equal(
      markdownToTelegramHtml('[docs](https://a.test "Title")'),
      '<a href="https://a.test">docs</a>'
    )
    assert.equal(
      markdownToTelegramHtml("[docs](https://a.test 'Single (title)')"),
      '<a href="https://a.test">docs</a>'
    )
    assert.equal(
      markdownToTelegramHtml('[docs](https://a.test/p?a=1&b=2 "Title ) with paren")'),
      '<a href="https://a.test/p?a=1&amp;b=2">docs</a>'
    )
    assert.equal(
      markdownToTelegramHtml('[mail](mailto:hi@a.test "Email us")'),
      '<a href="mailto:hi@a.test">mail</a>'
    )
    assert.equal(
      markdownToTelegramHtml('[bad](javascript:alert(1) "Title")'),
      '[bad](javascript:alert(1) "Title")'
    )
    assert.equal(
      markdownToTelegramHtml('[bad](https://a.test unquoted title)'),
      '[bad](https://a.test unquoted title)'
    )
  })

  test('K088-R1: unclosed markers across lines stay literal with no broken tags', ({ assert }) => {
    assert.equal(markdownToTelegramHtml('**unclosed\nacross lines'), '**unclosed\nacross lines')
    assert.equal(
      markdownToTelegramHtml('`unclosed code\nacross lines'),
      '`unclosed code\nacross lines'
    )
    assert.equal(
      markdownToTelegramHtml('[unclosed\nlink](https://a.test'),
      '[unclosed\nlink](https://a.test'
    )
    assert.equal(markdownToTelegramHtml('**unclosed\n# Heading'), '**unclosed\n<b>Heading</b>')
    assert.equal(
      markdownToTelegramHtml('- **unclosed\n- **closed**'),
      '• **unclosed\n• <b>closed</b>'
    )
  })
})
