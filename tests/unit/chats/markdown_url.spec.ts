import { test } from '@japa/runner'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type MarkdownUrlModule = {
  isSafeMarkdownUrl: (href: string | undefined | null) => boolean
}

test.group('Web Markdown link allowlist (K088, MDR-03)', () => {
  test('allows only http, https, and mailto URLs', async ({ assert }) => {
    const moduleUrl = pathToFileURL(
      join(process.cwd(), 'inertia/components/chats/markdown_url.ts')
    ).href
    const { isSafeMarkdownUrl } = (await import(moduleUrl)) as MarkdownUrlModule

    assert.isTrue(isSafeMarkdownUrl('https://example.test/docs?a=1&b=2'))
    assert.isTrue(isSafeMarkdownUrl('http://example.test'))
    assert.isTrue(isSafeMarkdownUrl('HTTPS://EXAMPLE.TEST'))
    assert.isTrue(isSafeMarkdownUrl('mailto:hello@example.test'))

    assert.isFalse(isSafeMarkdownUrl('javascript:alert(1)'))
    assert.isFalse(isSafeMarkdownUrl('JAVASCRIPT:alert(1)'))
    assert.isFalse(isSafeMarkdownUrl('  javascript:alert(1)'))
    assert.isFalse(isSafeMarkdownUrl('java\tscript:alert(1)'))
    assert.isFalse(isSafeMarkdownUrl('data:text/html,<script>alert(1)</script>'))
    assert.isFalse(isSafeMarkdownUrl('vbscript:msgbox(1)'))
    assert.isFalse(isSafeMarkdownUrl('file:///etc/passwd'))
    assert.isFalse(isSafeMarkdownUrl('tel:+1234567890'))
    assert.isFalse(isSafeMarkdownUrl('/relative/path'))
    assert.isFalse(isSafeMarkdownUrl('//example.test'))
    assert.isFalse(isSafeMarkdownUrl('https://'))
    assert.isFalse(isSafeMarkdownUrl('mailto:'))
    assert.isFalse(isSafeMarkdownUrl(''))
    assert.isFalse(isSafeMarkdownUrl('   '))
    assert.isFalse(isSafeMarkdownUrl(null))
    assert.isFalse(isSafeMarkdownUrl(undefined))
  })
})
