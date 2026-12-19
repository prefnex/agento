/**
 * Notion API transport contract (K067, CN-01/T501): the connector's
 * tool layer speaks only this plain-data surface; the official-SDK
 * implementation lives under `app/integrations/connectors/notion/`
 * and is bound by the connections provider (ARC-21). Auth is
 * per-connection: callers pass the K062-resolved workspace token
 * (Notion OAuth returns a bot token stored as a K041 secret; no
 * refresh — `supportsRefresh: false`). Implementations return
 * TRIMMED shapes only (CN-07): page/database metadata, flattened
 * bounded block text, capped database rows — never raw payloads.
 */

/**
 * A Notion API failure kept typed (K067, T102): an unshared page
 * (`object_not_found` — Notion answers 404 when the integration was
 * never invited to the page) is DISTINCT from a capability refusal
 * (`restricted_resource`, 403) and from rate limiting (429,
 * retryable). Messages never carry tokens.
 */
export class NotionClientError extends Error {
  readonly code:
    'NOTION_API_ERROR' | 'NOTION_RATE_LIMITED' | 'NOTION_UNSHARED_PAGE' | 'NOTION_PERMISSION_DENIED'
  readonly status: number
  /** The provider error code (`object_not_found`, `rate_limited`, ...). */
  readonly notionCode: string | null
  /** Retryable transient failures: 429s and provider 5xx. */
  readonly retryable: boolean

  constructor(status: number, notionCode: string | null) {
    const unshared = notionCode === 'object_not_found'
    const denied = notionCode === 'restricted_resource'
    const rateLimited = status === 429 || notionCode === 'rate_limited'
    // K067-R7: the SDK's own request-timeout carries no HTTP status;
    // it is a transient, retryable failure, never a usage error.
    const timedOut = notionCode === 'notionhq_client_request_timeout'
    const noTitleProperty = notionCode === 'no_title_property'
    super(
      unshared
        ? 'This page or database is not shared with the connected Notion integration (or does not exist). Share it with the integration in Notion, then try again.'
        : denied
          ? 'The connected Notion integration does not have permission to do this.'
          : rateLimited
            ? 'Notion rate limit reached; try again later.'
            : timedOut
              ? 'The request to Notion timed out; try again.'
              : noTitleProperty
                ? 'Could not determine the title property of this database from its schema. Pass the title property name explicitly (titleProperty) or check the database has a title property.'
                : `Notion API error (status ${status}${notionCode ? `, ${notionCode}` : ''}).`
    )
    this.name = 'NotionClientError'
    this.code = unshared
      ? 'NOTION_UNSHARED_PAGE'
      : denied
        ? 'NOTION_PERMISSION_DENIED'
        : rateLimited
          ? 'NOTION_RATE_LIMITED'
          : 'NOTION_API_ERROR'
    this.status = status
    this.notionCode = notionCode
    this.retryable = rateLimited || timedOut || status >= 500
  }
}

export interface NotionClientAuth {
  accessToken: string
}

/** Trimmed search/query hit (CN-07): metadata + title only. */
export interface NotionObjectSummary {
  id: string
  object: 'page' | 'data_source' | 'database' | string
  title: string | null
  url: string | null
  lastEditedTime: string | null
  archived: boolean
}

/** One flattened page property (CN-07): bounded plain text per value. */
export interface NotionPropertyText {
  name: string
  type: string
  text: string | null
}

export interface NotionPageDetail extends NotionObjectSummary {
  properties: NotionPropertyText[]
}

export interface NotionDatabaseRow extends NotionPageDetail {}

export type NotionParentType = 'page' | 'database' | 'data_source' | 'workspace'

export abstract class NotionClient {
  abstract search(input: {
    auth: NotionClientAuth
    query: string
    objectType?: 'page' | 'data_source' | null
    pageSize: number
  }): Promise<NotionObjectSummary[]>

  /** Page properties plus block-tree text flattened to a bounded excerpt (CN-07). */
  abstract readPage(input: {
    auth: NotionClientAuth
    id: string
  }): Promise<{ page: NotionPageDetail; text: string; truncated: boolean }>

  /**
   * Bounded rows of a database across ALL its data sources
   * (K067-R2/R4), with disclosure: `sourcesQueried` counts the
   * data sources actually queried and `truncated` is true when
   * rows/sources were dropped by the bounds.
   */
  abstract queryDatabase(input: {
    auth: NotionClientAuth
    databaseId: string
    pageSize: number
  }): Promise<{ rows: NotionDatabaseRow[]; sourcesQueried: number; truncated: boolean }>

  abstract createPage(input: {
    auth: NotionClientAuth
    parentId?: string | null
    parentType?: NotionParentType
    /**
     * Title-property override for a database/data-source parent
     * (K067-R1). When absent the implementation resolves the
     * title-typed property from the data-source schema.
     */
    titleProperty?: string | null
    title: string
    content?: string | null
  }): Promise<{
    id: string
    url: string | null
    title: string | null
    /** True when content blocks were dropped by the write cap (K067-R3). */
    truncated: boolean
    /** Number of blocks dropped by the write cap (K067-R3). */
    droppedBlocks: number
  }>

  /** Appends text content as paragraph blocks to an existing page (K067 `edit`). */
  abstract appendBlocks(input: {
    auth: NotionClientAuth
    pageId: string
    content: string
  }): Promise<{
    /** Page id the blocks were appended to. */
    id: string
    /** True when content blocks were dropped by the write cap (K067-R3). */
    truncated: boolean
    /** Number of blocks dropped by the write cap (K067-R3). */
    droppedBlocks: number
  }>

  /** Archives a page (K067 `delete`, sensitive at the tool layer). */
  abstract archivePage(input: {
    auth: NotionClientAuth
    pageId: string
  }): Promise<{ id: string; archived: boolean }>
}
