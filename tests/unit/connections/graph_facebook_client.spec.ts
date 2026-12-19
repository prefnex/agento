import { test } from '@japa/runner'
import GraphFacebookClient, {
  type FacebookFetchInitLike,
} from '#integrations/connectors/facebook/graph_facebook_client'
import { FacebookClientError } from '#contracts/facebook_client'

/**
 * K066: the real Graph client exercised against a protocol-shaped
 * fake transport (no network): page-token resolution inside the
 * client (user token → /me/accounts → page token on page calls),
 * trimmed shaping, typed rate-limit / token-expired errors.
 */

interface RecordedCall {
  method: string
  url: string
  bodyParams: Record<string, string>
}

function jsonResponse(
  status: number,
  body: unknown
): {
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
  text(): Promise<string>
} {
  return {
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

class FakeGraph {
  calls: RecordedCall[] = []
  quotaNext = false
  expiredNext = false

  fetch = async (url: string, init: FacebookFetchInitLike = {}) => {
    const method = init.method ?? 'GET'
    const parsed = new URL(url)
    const bodyParams: Record<string, string> = {}
    if (init.body) {
      for (const [key, value] of new URLSearchParams(init.body)) {
        bodyParams[key] = value
      }
    }
    this.calls.push({ method, url, bodyParams })
    const token = parsed.searchParams.get('access_token') ?? bodyParams.access_token ?? null
    const path = parsed.pathname.replace('/v22.0', '')

    if (this.quotaNext) {
      this.quotaNext = false
      return jsonResponse(400, { error: { message: 'rate', code: 613 } })
    }
    if (this.expiredNext) {
      this.expiredNext = false
      return jsonResponse(401, { error: { message: 'expired', code: 190, error_subcode: 463 } })
    }

    if (path === '/me/accounts' && method === 'GET') {
      if (token !== 'user-token-1') {
        return jsonResponse(401, { error: { message: 'bad token', code: 190 } })
      }
      return jsonResponse(200, {
        data: [
          { id: 'page-1', name: 'Main Page', access_token: 'page-token-1' },
          { id: 'page-2', name: 'Second Page', access_token: 'page-token-2' },
        ],
      })
    }
    if (path === '/page-1' && method === 'GET') {
      if (token !== 'page-token-1') {
        return jsonResponse(400, { error: { message: 'needs page token', code: 190 } })
      }
      return jsonResponse(200, {
        id: 'page-1',
        name: 'Main Page',
        fan_count: 1200,
        followers_count: 1300,
        posts: {
          data: [
            {
              id: 'page-1_post-1',
              message: 'x'.repeat(900),
              created_time: '2026-12-19T00:00:00+0000',
              permalink_url: 'https://facebook.example/page-1_post-1',
            },
          ],
        },
      })
    }
    if (path === '/page-1_post-1/comments' && method === 'GET') {
      return jsonResponse(200, {
        data: [
          {
            id: 'comment-1',
            message: 'Nice post!',
            from: { name: 'Bob' },
            created_time: '2026-12-19T01:00:00+0000',
          },
        ],
      })
    }
    if (path === '/page-1/feed' && method === 'POST') {
      if (token !== 'page-token-1') {
        return jsonResponse(400, { error: { message: 'needs page token', code: 190 } })
      }
      return jsonResponse(200, {
        id: `page-1_post-${bodyParams.published === 'false' ? 'draft' : 'new'}`,
      })
    }
    if (path === '/page-1_post-1' && method === 'POST') {
      return jsonResponse(200, { id: 'page-1_post-1' })
    }
    if (path === '/comment-1/comments' && method === 'POST') {
      return jsonResponse(200, { id: 'comment-reply-1' })
    }
    if (path === '/page-1_post-1' && method === 'DELETE') {
      return jsonResponse(200, { success: true })
    }
    return jsonResponse(404, { error: { message: 'unknown', code: 803 } })
  }
}

const AUTH = { accessToken: 'user-token-1' }

function makeClient(fake: FakeGraph): GraphFacebookClient {
  return new GraphFacebookClient(fake.fetch)
}

test.group('GraphFacebookClient (K066)', () => {
  test('listPages: id+name only — page tokens never surface', async ({ assert }) => {
    const fake = new FakeGraph()
    const client = makeClient(fake)
    const pages = await client.listPages({ auth: AUTH })
    assert.deepEqual(pages, [
      { id: 'page-1', name: 'Main Page' },
      { id: 'page-2', name: 'Second Page' },
    ])
    assert.notInclude(JSON.stringify(pages), 'page-token')
  })

  test('insights: resolves page token internally and trims post excerpts', async ({ assert }) => {
    const fake = new FakeGraph()
    const client = makeClient(fake)
    const insights = await client.getPageInsights({ auth: AUTH, pageId: 'page-1' })
    assert.equal(insights.page.name, 'Main Page')
    assert.equal(insights.fanCount, 1200)
    assert.equal(insights.followersCount, 1300)
    assert.equal(insights.recentPosts[0].messageExcerpt?.length, 500, 'CN-07 excerpt cap')
    const pageCall = fake.calls.find((call) => call.url.includes('/page-1?'))
    assert.include(pageCall?.url ?? '', 'page-token-1', 'page calls carry the PAGE token')
    assert.notInclude(pageCall?.url ?? '', 'user-token-1')
  })

  test('draft/publish/reply/delete request shapes use the page token', async ({ assert }) => {
    const fake = new FakeGraph()
    const client = makeClient(fake)
    const draft = await client.createDraftPost({ auth: AUTH, pageId: 'page-1', body: 'Soon' })
    assert.equal(draft.id, 'page-1_post-draft')
    const draftCall = fake.calls.find(
      (call) => call.method === 'POST' && call.url.includes('/feed')
    )
    assert.equal(draftCall?.bodyParams.published, 'false')
    assert.equal(draftCall?.bodyParams.access_token, 'page-token-1')

    const published = await client.publishPost({
      auth: AUTH,
      pageId: 'page-1',
      postId: 'page-1_post-1',
    })
    assert.equal(published.id, 'page-1_post-1')
    const publishCall = fake.calls.find(
      (call) => call.method === 'POST' && call.bodyParams.published === 'true'
    )
    assert.isDefined(publishCall)
    assert.include(publishCall?.url ?? '', '/page-1_post-1')

    const reply = await client.replyToComment({
      auth: AUTH,
      pageId: 'page-1',
      commentId: 'comment-1',
      message: 'Thanks!',
    })
    assert.equal(reply.id, 'comment-reply-1')

    const comments = await client.listComments({
      auth: AUTH,
      pageId: 'page-1',
      postId: 'page-1_post-1',
    })
    assert.deepEqual(comments, [
      {
        id: 'comment-1',
        messageExcerpt: 'Nice post!',
        fromName: 'Bob',
        createdTime: '2026-12-19T01:00:00+0000',
      },
    ])

    const deleted = await client.deletePost({
      auth: AUTH,
      pageId: 'page-1',
      postId: 'page-1_post-1',
    })
    assert.equal(deleted.id, 'page-1_post-1')
  })

  test('errors: rate limit typed retryable; 190 typed token-expired; unknown page typed', async ({
    assert,
  }) => {
    const fake = new FakeGraph()
    const client = makeClient(fake)
    fake.quotaNext = true
    let quota: unknown = null
    try {
      await client.listPages({ auth: AUTH })
    } catch (error) {
      quota = error
    }
    assert.instanceOf(quota, FacebookClientError)
    assert.equal((quota as FacebookClientError).code, 'FACEBOOK_RATE_LIMITED')
    assert.isTrue((quota as FacebookClientError).retryable)

    fake.expiredNext = true
    let expired: unknown = null
    try {
      await client.listPages({ auth: AUTH })
    } catch (error) {
      expired = error
    }
    assert.instanceOf(expired, FacebookClientError)
    assert.equal((expired as FacebookClientError).code, 'FACEBOOK_TOKEN_EXPIRED')
    assert.equal((expired as FacebookClientError).status, 401)
    assert.equal((expired as FacebookClientError).graphCode, 190)

    let unknownPage: unknown = null
    try {
      await client.getPageInsights({ auth: AUTH, pageId: 'nope' })
    } catch (error) {
      unknownPage = error
    }
    assert.instanceOf(unknownPage, FacebookClientError)
    assert.equal((unknownPage as FacebookClientError).status, 404)
  })
})
