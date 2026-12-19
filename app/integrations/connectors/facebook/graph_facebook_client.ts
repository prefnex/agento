import {
  FacebookClient,
  FacebookClientError,
  type FacebookClientAuth,
  type FacebookCommentSummary,
  type FacebookPageInfo,
  type FacebookPageInsights,
  type FacebookPostSummary,
} from '#contracts/facebook_client'

/**
 * Facebook Graph API client (K066, CN-01): Meta ships no official
 * Node SDK, so this is the official Graph API over HTTPS behind
 * the {@link FacebookClient} contract — the documented CN-01
 * fallback (K066 spec). Versioned endpoints under
 * `https://graph.facebook.com/v22.0`.
 *
 * Auth: callers pass the K062-resolved USER access token (the
 * connection's external account is the user, INT-05). Page access
 * tokens are resolved HERE at execution time via `GET /me/accounts`
 * and used only inside this module — they never surface to the
 * tool layer, the model, activity logs, or job payloads (T600).
 * Every Graph error maps to a typed {@link FacebookClientError}
 * (rate-limit and token-expired codes classified); messages never
 * carry tokens or provider payloads (SCR-05).
 *
 * Reads return trimmed shapes (CN-07): post/comment message
 * excerpts bounded during shaping, page rows are id+name only.
 * The fetch surface is injectable so unit tests stub the Graph
 * transport with a protocol-shaped fake and no network
 * (K063-R3/K065 precedent). Scheduled publishing is Agento-side
 * (K066: delayed job re-verifies the K040 approval at fire time),
 * so this client exposes immediate publish only — no
 * `scheduled_publish_time` use.
 */
const GRAPH_API_BASE = 'https://graph.facebook.com/v22.0'
/** Bounded /me/accounts pagination (K066-R9). */
const ACCOUNT_PAGE_LIMIT = 5
const INSIGHTS_POSTS_LIMIT = 10
const MESSAGE_EXCERPT_CHARS = 500

export interface FacebookFetchInitLike {
  method?: string
  headers?: Record<string, string>
  body?: string
}

export interface FacebookFetchResponseLike {
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
  text(): Promise<string>
}

export type FacebookFetchLike = (
  url: string,
  init?: FacebookFetchInitLike
) => Promise<FacebookFetchResponseLike>

interface GraphAccount {
  id?: string | null
  name?: string | null
  access_token?: string | null
}

interface GraphPost {
  id?: string | null
  message?: string | null
  created_time?: string | null
  permalink_url?: string | null
}

interface GraphComment {
  id?: string | null
  message?: string | null
  from?: { name?: string | null } | null
  created_time?: string | null
}

function excerptOf(message: string | null | undefined): string | null {
  if (!message) {
    return null
  }
  return message.length > MESSAGE_EXCERPT_CHARS ? message.slice(0, MESSAGE_EXCERPT_CHARS) : message
}

function postSummaryOf(post: GraphPost): FacebookPostSummary {
  return {
    id: post.id ?? '',
    createdTime: post.created_time ?? null,
    messageExcerpt: excerptOf(post.message),
    permalinkUrl: post.permalink_url ?? null,
  }
}

function commentSummaryOf(comment: GraphComment): FacebookCommentSummary {
  return {
    id: comment.id ?? '',
    messageExcerpt: excerptOf(comment.message),
    fromName: comment.from?.name ?? null,
    createdTime: comment.created_time ?? null,
  }
}

function defaultFetch(
  url: string,
  init?: FacebookFetchInitLike
): Promise<FacebookFetchResponseLike> {
  // Boundary cast: our minimal init shape forwards to the platform
  // fetch unchanged (string bodies only, SCR-05-safe headers).
  const requestInit: RequestInit | undefined = init
    ? { method: init.method, headers: init.headers, body: init.body }
    : undefined
  return fetch(url, requestInit) as Promise<FacebookFetchResponseLike>
}

/**
 * The Graph-backed Facebook client behind {@link FacebookClient}
 * (K066). The fetch function is injectable for tests; production
 * uses global fetch with the per-connection USER token from K062.
 */
export default class GraphFacebookClient extends FacebookClient {
  constructor(
    private fetchFn: FacebookFetchLike = defaultFetch,
    private apiBase: string = GRAPH_API_BASE
  ) {
    super()
  }

  private async request<T>(
    path: string,
    init: { method?: string; params?: Record<string, string>; body?: Record<string, string> } = {}
  ): Promise<T> {
    const params = new URLSearchParams(init.params ?? {})
    let body: string | undefined
    const headers: Record<string, string> = {}
    if (init.body) {
      body = new URLSearchParams(init.body).toString()
      headers['content-type'] = 'application/x-www-form-urlencoded'
    }
    const query = params.toString()
    const url = `${this.apiBase}${path}${query ? `?${query}` : ''}`
    let response: FacebookFetchResponseLike
    try {
      response = await this.fetchFn(url, { method: init.method ?? 'GET', headers, body })
    } catch {
      // K066-R4: a transport failure mid-POST is indeterminate —
      // Graph may have accepted the write; never blind-retry.
      // GET failures are safe to retry (503-classified).
      if ((init.method ?? 'GET') === 'POST') {
        throw new FacebookClientError(0, null, null, { indeterminate: true })
      }
      throw new FacebookClientError(503, null, null, { forceCode: 'FACEBOOK_API_ERROR' })
    }
    if (response.status < 200 || response.status >= 300) {
      let graphCode: number | null = null
      let graphSubcode: number | null = null
      try {
        const payload = (await response.json()) as {
          error?: { code?: unknown; error_subcode?: unknown }
        }
        graphCode = typeof payload.error?.code === 'number' ? payload.error.code : null
        graphSubcode =
          typeof payload.error?.error_subcode === 'number' ? payload.error.error_subcode : null
      } catch {
        // Non-JSON error body: status alone classifies the failure.
      }
      throw new FacebookClientError(response.status, graphCode, graphSubcode)
    }
    return (await response.json()) as T
  }

  /**
   * Internal: page rows WITH tokens — never leaves this module.
   * K066-R9: follows `paging.cursors.after` cursors, bounded to
   * ACCOUNT_PAGE_LIMIT pages so a pathological account shape
   * cannot loop forever.
   */
  private async listAccountPages(auth: FacebookClientAuth): Promise<GraphAccount[]> {
    const pages: GraphAccount[] = []
    let after: string | null = null
    for (let pageIndex = 0; pageIndex < ACCOUNT_PAGE_LIMIT; pageIndex++) {
      const params: Record<string, string> = {
        fields: 'id,name,access_token',
        access_token: auth.accessToken,
        limit: '100',
      }
      if (after) {
        params.after = after
      }
      const data = await this.request<{
        data?: GraphAccount[]
        paging?: { cursors?: { after?: string | null } | null } | null
      }>('/me/accounts', { params })
      pages.push(...(data.data ?? []))
      after = data.paging?.cursors?.after ?? null
      if (!after) {
        break
      }
    }
    return pages
  }

  /** Resolves the page access token for `pageId` (execution-time only). */
  private async pageTokenFor(auth: FacebookClientAuth, pageId: string): Promise<string> {
    const pages = await this.listAccountPages(auth)
    const page = pages.find((entry) => entry.id === pageId)
    if (!page) {
      throw new FacebookClientError(404, 803, null)
    }
    if (!page.access_token) {
      // K066-R9: the Page exists but carries no usable token.
      throw new FacebookClientError(400, null, null, { forceCode: 'FACEBOOK_PAGE_NO_TOKEN' })
    }
    return page.access_token
  }

  async listPages(input: { auth: FacebookClientAuth }): Promise<FacebookPageInfo[]> {
    const pages = await this.listAccountPages(input.auth)
    // K066-R9: tokenless pages are excluded from resolvable
    // candidates (direct id requests surface FACEBOOK_PAGE_NO_TOKEN
    // at the client layer instead).
    return pages
      .filter(
        (page) =>
          typeof page.id === 'string' && page.id.length > 0 && typeof page.access_token === 'string'
      )
      .map((page) => ({ id: page.id as string, name: page.name ?? '' }))
  }

  async getPageInsights(input: {
    auth: FacebookClientAuth
    pageId: string
  }): Promise<FacebookPageInsights> {
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    const page = await this.request<{
      id?: string | null
      name?: string | null
      fan_count?: number | null
      followers_count?: number | null
      posts?: { data?: GraphPost[] }
    }>(`/${encodeURIComponent(input.pageId)}`, {
      params: {
        fields: `name,fan_count,followers_count,posts.limit(${INSIGHTS_POSTS_LIMIT}){id,message,created_time,permalink_url}`,
        access_token: pageToken,
      },
    })
    return {
      page: { id: page.id ?? input.pageId, name: page.name ?? '' },
      followersCount: typeof page.followers_count === 'number' ? page.followers_count : null,
      fanCount: typeof page.fan_count === 'number' ? page.fan_count : null,
      recentPosts: (page.posts?.data ?? []).map(postSummaryOf),
    }
  }

  async listComments(input: {
    auth: FacebookClientAuth
    pageId: string
    postId: string
  }): Promise<FacebookCommentSummary[]> {
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    const data = await this.request<{ data?: GraphComment[] }>(
      `/${encodeURIComponent(input.postId)}/comments`,
      {
        params: {
          fields: 'id,message,from{name},created_time',
          access_token: pageToken,
          limit: '25',
        },
      }
    )
    return (data.data ?? []).map(commentSummaryOf)
  }

  async createDraftPost(input: {
    auth: FacebookClientAuth
    pageId: string
    body: string
    link?: string | null
  }): Promise<{ id: string }> {
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    const body: Record<string, string> = {
      message: input.body,
      published: 'false',
      access_token: pageToken,
    }
    if (input.link) {
      body.link = input.link
    }
    const created = await this.request<{ id?: string }>(
      `/${encodeURIComponent(input.pageId)}/feed`,
      { method: 'POST', body }
    )
    return { id: created.id ?? '' }
  }

  async publishPost(input: {
    auth: FacebookClientAuth
    pageId: string
    body?: string | null
    link?: string | null
    postId?: string | null
  }): Promise<{ id: string }> {
    // K066-R10: a draft id and fresh content are mutually
    // exclusive — refuse typed instead of silently ignoring one.
    if (input.postId && (input.body || input.link)) {
      throw new FacebookClientError(422, null, null, { forceCode: 'FACEBOOK_INVALID_INPUT' })
    }
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    if (input.postId) {
      const published = await this.request<{ id?: string }>(
        `/${encodeURIComponent(input.postId)}`,
        { method: 'POST', body: { published: 'true', access_token: pageToken } }
      )
      return { id: published.id ?? input.postId }
    }
    const body: Record<string, string> = {
      message: input.body ?? '',
      published: 'true',
      access_token: pageToken,
    }
    if (input.link) {
      body.link = input.link
    }
    const created = await this.request<{ id?: string }>(
      `/${encodeURIComponent(input.pageId)}/feed`,
      { method: 'POST', body }
    )
    return { id: created.id ?? '' }
  }

  async replyToComment(input: {
    auth: FacebookClientAuth
    pageId: string
    commentId: string
    message: string
  }): Promise<{ id: string }> {
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    const created = await this.request<{ id?: string }>(
      `/${encodeURIComponent(input.commentId)}/comments`,
      { method: 'POST', body: { message: input.message, access_token: pageToken } }
    )
    return { id: created.id ?? '' }
  }

  async deletePost(input: {
    auth: FacebookClientAuth
    pageId: string
    postId: string
  }): Promise<{ id: string }> {
    const pageToken = await this.pageTokenFor(input.auth, input.pageId)
    await this.request<Record<string, unknown>>(`/${encodeURIComponent(input.postId)}`, {
      method: 'DELETE',
      params: { access_token: pageToken },
    })
    return { id: input.postId }
  }
}
