/**
 * Facebook Graph API transport contract (K066, CN-01/T501): the
 * connector's service/tool layer speaks only this plain-data
 * surface; the Graph HTTPS implementation lives under
 * `app/integrations/connectors/facebook/` and is bound by the
 * connections provider (ARC-21). Meta ships no official Node SDK,
 * so the official Graph API over HTTPS is the transport (documented
 * deviation from CN-01's "official SDK" reading — K066 spec).
 *
 * Auth is per-connection: callers pass the K062-resolved USER
 * access token; page access tokens are resolved inside the
 * implementation at execution time and NEVER surface to the tool
 * layer, the model, or job payloads (T600). Token refresh/expiry
 * semantics stay in `ConnectionService` (Facebook links do not
 * refresh: expiry surfaces as the K062 stopped flow, INT-23).
 * Implementations return TRIMMED shapes only (CN-07).
 */

/**
 * A Graph API failure with its provider codes kept typed (K066,
 * T102): rate limits (Graph codes 4/17/32/613) carry
 * `FACEBOOK_RATE_LIMITED`; expired/invalid tokens (190/463/467)
 * carry `FACEBOOK_TOKEN_EXPIRED` so the tool spine treats them
 * like a 401 (one force-refresh attempt, which for Facebook
 * resolves to the typed stopped refusal). Messages never carry
 * tokens or provider payloads (SCR-05).
 */
export class FacebookClientError extends Error {
  readonly code:
    | 'FACEBOOK_API_ERROR'
    | 'FACEBOOK_RATE_LIMITED'
    | 'FACEBOOK_TOKEN_EXPIRED'
    | 'FACEBOOK_PERMISSION_DENIED'
    | 'FACEBOOK_PAGE_NO_TOKEN'
    | 'FACEBOOK_INVALID_INPUT'
    | 'FACEBOOK_OUTCOME_UNKNOWN'
  readonly status: number
  readonly graphCode: number | null
  readonly graphSubcode: number | null
  /** Retryable transient failures: rate limits, unparseable 429, and 5xx. */
  readonly retryable: boolean
  /**
   * K066-R4: the request may have been accepted by Graph but the
   * response was lost (transport failure mid-POST). Retrying blind
   * could double-publish — callers must treat this as indeterminate
   * and never re-POST.
   */
  readonly indeterminate: boolean

  constructor(
    status: number,
    graphCode: number | null,
    graphSubcode: number | null,
    options: { indeterminate?: boolean; forceCode?: FacebookClientError['code'] } = {}
  ) {
    // K066-R8: unparseable HTTP 429 (no Graph code) is still a
    // rate limit; codes 200/10 are permission errors (terminal).
    const rateLimited =
      status === 429 || graphCode === 4 || graphCode === 17 || graphCode === 32 || graphCode === 613
    const tokenExpired = graphCode === 190 || graphCode === 463 || graphCode === 467
    const permissionDenied = graphCode === 200 || graphCode === 10
    const indeterminate = options.indeterminate === true
    super(
      indeterminate
        ? 'The Facebook request outcome is unknown; it may already have been accepted.'
        : rateLimited
          ? 'Facebook rate limit reached; try again later.'
          : tokenExpired
            ? 'The Facebook connection token has expired.'
            : permissionDenied
              ? 'Facebook refused this action for lack of permission.'
              : options.forceCode === 'FACEBOOK_PAGE_NO_TOKEN'
                ? 'This Facebook Page has no usable access token.'
                : options.forceCode === 'FACEBOOK_INVALID_INPUT'
                  ? 'The Facebook request was invalid.'
                  : `Facebook Graph API error (status ${status}${graphCode !== null ? `, code ${graphCode}` : ''}).`
    )
    this.name = 'FacebookClientError'
    this.code =
      options.forceCode ??
      (indeterminate
        ? 'FACEBOOK_OUTCOME_UNKNOWN'
        : rateLimited
          ? 'FACEBOOK_RATE_LIMITED'
          : tokenExpired
            ? 'FACEBOOK_TOKEN_EXPIRED'
            : permissionDenied
              ? 'FACEBOOK_PERMISSION_DENIED'
              : 'FACEBOOK_API_ERROR')
    this.status = status
    this.graphCode = graphCode
    this.graphSubcode = graphSubcode
    this.retryable = !indeterminate && (rateLimited || status >= 500)
    this.indeterminate = indeterminate
  }
}

export interface FacebookClientAuth {
  accessToken: string
}

/** A Page the user's token can act on (INT-05 candidate shape). Never carries the page token. */
export interface FacebookPageInfo {
  id: string
  name: string
}

/** Trimmed recent-post row (CN-07): bounded message excerpt, no raw payload. */
export interface FacebookPostSummary {
  id: string
  createdTime: string | null
  messageExcerpt: string | null
  permalinkUrl: string | null
}

/** Trimmed page insights (CN-07). */
export interface FacebookPageInsights {
  page: FacebookPageInfo
  followersCount: number | null
  fanCount: number | null
  recentPosts: FacebookPostSummary[]
}

/** Trimmed comment row (CN-07): bounded excerpt, author display name only. */
export interface FacebookCommentSummary {
  id: string
  messageExcerpt: string | null
  fromName: string | null
  createdTime: string | null
}

export abstract class FacebookClient {
  /** Pages the USER token administers (GET /me/accounts) — ids/names only, no page tokens. */
  abstract listPages(input: { auth: FacebookClientAuth }): Promise<FacebookPageInfo[]>

  abstract getPageInsights(input: {
    auth: FacebookClientAuth
    pageId: string
  }): Promise<FacebookPageInsights>

  /** Comments on one post, trimmed (CN-06 framing rides at the tool layer). */
  abstract listComments(input: {
    auth: FacebookClientAuth
    pageId: string
    postId: string
  }): Promise<FacebookCommentSummary[]>

  /** Creates an UNPUBLISHED post (draft) on the page; returns its id. */
  abstract createDraftPost(input: {
    auth: FacebookClientAuth
    pageId: string
    body: string
    link?: string | null
  }): Promise<{ id: string }>

  /**
   * Publishes immediately: a prepared draft by id when `postId` is
   * given, otherwise a fresh published post with `body`.
   */
  abstract publishPost(input: {
    auth: FacebookClientAuth
    pageId: string
    body?: string | null
    link?: string | null
    postId?: string | null
  }): Promise<{ id: string }>

  abstract replyToComment(input: {
    auth: FacebookClientAuth
    pageId: string
    commentId: string
    message: string
  }): Promise<{ id: string }>

  abstract deletePost(input: {
    auth: FacebookClientAuth
    pageId: string
    postId: string
  }): Promise<{ id: string }>
}
