import { test } from '@japa/runner'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DateTime } from 'luxon'
import {
  cleanFeedUrl,
  dedupeHashForUrl,
  isPrivateAddress,
  validateSourceUrl,
} from '#contracts/feed_source'
import { UserUrlFeedSource, parseFeedDocument } from '#integrations/feed/user_url_feed_source'

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Tech Daily</title>
    <item>
      <title><![CDATA[AI chips get faster]]></title>
      <link>https://example.com/news/ai-chips?utm_source=x&amp;id=7</link>
      <description>&lt;p&gt;New silicon &lt;b&gt;doubles&lt;/b&gt; throughput.&lt;/p&gt;</description>
      <pubDate>Wed, 16 Dec 2026 09:30:00 GMT</pubDate>
      <media:content url="https://example.com/img/chips.jpg" type="image/jpeg"/>
    </item>
    <item>
      <title>Gold steadies</title>
      <link>https://example.com/news/gold</link>
      <description>هادئ عند مستويات مرتفعة.</description>
      <pubDate>Wed, 16 Dec 2026 08:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>World Wire</title>
  <entry>
    <title>Markets rally</title>
    <link rel="enclosure" type="image/png" href="https://example.com/m.png"/>
    <link rel="alternate" href="https://example.com/markets"/>
    <summary>Stocks rose into the close.</summary>
    <published>2026-12-16T07:00:00Z</published>
  </entry>
</feed>`

const PAGE = `<!doctype html><html><head><title>Story &amp; Analysis</title>
<meta property="og:image" content="/cover.jpg">
<script>trackEverything()</script></head>
<body><nav>Menu ignore me</nav><article><h1>Story</h1>
<p>أول فقرة مهمة في المقال الطويل الذي يتحدث عن الأخبار الاقتصادية والذهب.</p>
<style>.x{color:red}</style></article></body></html>`

interface StubServer {
  base: string
  hits: Record<string, number>
  close: () => Promise<void>
}

async function startStub(): Promise<StubServer> {
  const hits: Record<string, number> = {}
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '/'
    hits[path] = (hits[path] ?? 0) + 1
    if (path === '/rss.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' }).end(RSS)
    } else if (path === '/page') {
      res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
    } else if (path === '/redirect-ok') {
      res.writeHead(302, { location: '/rss.xml' }).end()
    } else if (path === '/redirect-private') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end()
    } else if (path === '/drip') {
      // K058-R3: byte every 50ms, never ends on its own.
      res.writeHead(200, { 'content-type': 'text/html' })
      const timer = setInterval(() => res.write('x'), 50)
      res.on('close', () => clearInterval(timer))
    } else if (path === '/big') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('x'.repeat(1_500_000))
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** Stub source: reaches 127.0.0.1, still refuses every other private range. */
function stubSource(): UserUrlFeedSource {
  return new UserUrlFeedSource({
    lookupFn: async () => ['127.0.0.1'],
    isAddressAllowedForTesting: (ip) => ip === '127.0.0.1',
  })
}

test.group('Feed source (K058)', () => {
  test('save-time SSRF guard refuses private/loopback/link-local and odd IP forms', async ({
    assert,
  }) => {
    const refused = [
      'http://127.0.0.1/feed.xml',
      'http://10.0.0.5/feed',
      'http://172.16.0.1/feed',
      'http://192.168.1.1/feed',
      'http://169.254.169.254/latest',
      'http://100.64.0.1/feed',
      'http://0.0.0.0/feed',
      'http://[::1]/feed',
      'http://[fe80::1]/feed',
      'http://[fd00::1]/feed',
      // K058-R1: hex-tail IPv4-mapped/compatible forms.
      'http://[::ffff:7f00:1]/feed',
      'http://[::ffff:a9fe:a9fe]/feed',
      'http://[::ffff:0a00:0001]/feed',
      'http://[::ffff:c0a8:101]/feed',
      'http://[::7f00:1]/feed',
      'http://0x7f000001/feed',
      'http://2130706433/feed',
      'http://localhost/feed',
      'https://printer.local/feed',
      'https://nas.internal/feed',
      'https://router/feed',
      'ftp://example.com/feed',
      'https://user:pass@example.com/feed',
      'file:///etc/passwd',
      'not-a-url',
    ]
    for (const url of refused) {
      assert.isFalse(validateSourceUrl(url), url)
    }
    assert.isTrue(validateSourceUrl('https://example.com/feed.xml'))
    assert.isTrue(validateSourceUrl('http://news.example.org/rss'))
    assert.isTrue(validateSourceUrl('https://8.8.8.8/feed.xml'))
    assert.isFalse(isPrivateAddress('8.8.8.8'))
    assert.isTrue(isPrivateAddress('::ffff:127.0.0.1'))
    // K058-R1: public hex-mapped form (8.8.8.8) stays allowed.
    assert.isTrue(validateSourceUrl('http://[::ffff:808:808]/feed'))
    assert.isFalse(isPrivateAddress('::ffff:808:808'))
    assert.isTrue(isPrivateAddress('::ffff:7f00:1'))
    assert.isTrue(isPrivateAddress('::ffff:a9fe:a9fe'))
    assert.isTrue(isPrivateAddress('::7f00:1'))
    assert.isFalse(isPrivateAddress('::808:808'))
  })

  test('K058-R2: out-of-range numeric entities decode to nothing, surrounding items survive', async ({
    assert,
  }) => {
    const poisoned = RSS.replace('New silicon', 'Broken &#x110000; and &#1114113; silicon')
    const candidates = parseFeedDocument(poisoned, 'https://example.com/feed.xml', null)
    assert.lengthOf(candidates, 2)
    assert.include(candidates[0].summary, 'silicon')
    assert.notInclude(candidates[0].summary, '110000')
  })

  test('cleaned URL + dedupe hash ignore tracking params and fragments', async ({ assert }) => {
    const a = cleanFeedUrl('https://Example.com/news/story/?utm_source=x&id=7#top')
    const b = cleanFeedUrl('https://example.com/news/story?id=7')
    assert.equal(a, b)
    assert.equal(
      dedupeHashForUrl('https://example.com/a?utm_medium=y')?.toString('hex'),
      dedupeHashForUrl('https://example.com/a')?.toString('hex')
    )
    assert.isTrue(Buffer.isBuffer(dedupeHashForUrl('https://example.com/a')))
  })

  test('RSS parsing yields bounded candidates with source name, link, image and date', async ({
    assert,
  }) => {
    const candidates = parseFeedDocument(RSS, 'https://example.com/feed.xml', null)
    assert.equal(candidates.length, 2)
    assert.equal(candidates[0].title, 'AI chips get faster')
    assert.equal(candidates[0].sourceName, 'Tech Daily')
    assert.equal(candidates[0].sourceUrl, 'https://example.com/news/ai-chips?id=7')
    assert.include(candidates[0].summary, 'doubles throughput')
    assert.equal(candidates[0].imageUrl, 'https://example.com/img/chips.jpg')
    assert.equal(
      candidates[0].publishedAt?.toISO(),
      DateTime.fromRFC2822('Wed, 16 Dec 2026 09:30:00 GMT').toISO()
    )
    assert.equal(candidates[1].title, 'Gold steadies')
  })

  test('Atom parsing prefers alternate link and enclosure image', async ({ assert }) => {
    const candidates = parseFeedDocument(ATOM, 'https://example.com/atom.xml', 'My Wire')
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].sourceName, 'My Wire')
    assert.equal(candidates[0].sourceUrl, 'https://example.com/markets')
    assert.equal(candidates[0].imageUrl, 'https://example.com/m.png')
    assert.equal(candidates[0].summary, 'Stocks rose into the close.')
  })

  test('plain page reduces to title + bounded excerpt, scripts/nav stripped', async ({
    assert,
  }) => {
    const candidates = parseFeedDocument(PAGE, 'https://example.com/story', null)
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].title, 'Story & Analysis')
    assert.include(candidates[0].summary, 'أول فقرة مهمة')
    assert.notInclude(candidates[0].summary, 'trackEverything')
    assert.notInclude(candidates[0].summary, 'Menu ignore me')
    assert.equal(candidates[0].imageUrl, 'https://example.com/cover.jpg')
    assert.isNull(candidates[0].publishedAt)
  })

  test('stub server: RSS fetch, same-host redirect follow, oversize refusal', async ({
    assert,
  }) => {
    const stub = await startStub()
    try {
      const source = stubSource()
      const direct = await source.fetch([{ url: `${stub.base}/rss.xml` }], null)
      assert.equal(direct.length, 2)
      assert.equal(direct[0].sourceName, 'Tech Daily')

      const redirected = await source.fetch([{ url: `${stub.base}/redirect-ok` }], null)
      assert.equal(redirected.length, 2)

      const big = await source.fetch([{ url: `${stub.base}/big` }], null)
      assert.equal(big.length, 0)
    } finally {
      await stub.close()
    }
  })

  test('SSRF at fetch time: DNS-to-private and redirect-to-link-local are refused before connecting', async ({
    assert,
  }) => {
    const stub = await startStub()
    try {
      // Production predicate + DNS that resolves the stub host to
      // loopback: refused without ever touching the stub.
      const guarded = new UserUrlFeedSource({ lookupFn: async () => ['127.0.0.1'] })
      const refused = await guarded.fetch([{ url: `${stub.base}/rss.xml` }], null)
      assert.equal(refused.length, 0)
      assert.equal(stub.hits['/rss.xml'] ?? 0, 0)

      // Literal loopback URL under the production predicate: refused.
      const literal = await new UserUrlFeedSource().fetch([{ url: `${stub.base}/rss.xml` }], null)
      assert.equal(literal.length, 0)
      assert.equal(stub.hits['/rss.xml'] ?? 0, 0)

      // Stub-reachable first hop redirecting to cloud metadata
      // link-local: the hop is re-guarded and refused.
      const viaStub = await stubSource().fetch([{ url: `${stub.base}/redirect-private` }], null)
      assert.equal(viaStub.length, 0)
      assert.equal(stub.hits['/redirect-private'], 1)

      // K058-R1 at fetch time: DNS answering a hex-mapped loopback
      // is refused pre-connect; literal hex-mapped loopback too.
      const mappedDns = new UserUrlFeedSource({ lookupFn: async () => ['::ffff:7f00:1'] })
      const mapped = await mappedDns.fetch([{ url: 'https://feed.example/rss.xml' }], null)
      assert.equal(mapped.length, 0)
      const literalMapped = await new UserUrlFeedSource().fetch(
        [{ url: `${stub.base.replace('127.0.0.1', '[::ffff:7f00:1]')}/rss.xml` }],
        null
      )
      assert.equal(literalMapped.length, 0)
      assert.equal(stub.hits['/rss.xml'] ?? 0, 0)
    } finally {
      await stub.close()
    }
  })

  test('K058-R3: absolute deadline frees the fetch against a drip server', async ({ assert }) => {
    const stub = await startStub()
    try {
      const source = new UserUrlFeedSource({
        lookupFn: async () => ['127.0.0.1'],
        isAddressAllowedForTesting: (ip) => ip === '127.0.0.1',
        timeoutMsForTesting: 300,
      })
      const started = Date.now()
      const candidates = await source.fetch([{ url: `${stub.base}/drip` }], null)
      const elapsed = Date.now() - started
      assert.equal(candidates.length, 0)
      assert.isBelow(elapsed, 1500, `drip fetch should die near the deadline, took ${elapsed}ms`)
      assert.equal(stub.hits['/drip'], 1)
    } finally {
      await stub.close()
    }
  })
})
