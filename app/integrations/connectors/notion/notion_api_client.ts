import { Client } from '@notionhq/client'
import {
  NotionClient,
  NotionClientError,
  type NotionClientAuth,
  type NotionDatabaseRow,
  type NotionObjectSummary,
  type NotionPageDetail,
  type NotionParentType,
  type NotionPropertyText,
} from '#contracts/notion_client'

/**
 * Notion API client (K067, CN-01): per-connection auth is the K062
 * workspace bot token handed in by the caller; there is no token
 * refresh (Notion tokens do not expire/rotate through OAuth here),
 * so a 401 surfaces to the tool layer like every other connector.
 * All reads return trimmed shapes (CN-07): search hits are
 * metadata + title, page reads flatten the block tree to a bounded
 * text excerpt, database queries resolve the database to its data
 * source (2025-09-03 API: `databases.query` no longer exists) and
 * cap rows. Provider failures map to {@link NotionClientError} —
 * `object_not_found` becomes the distinct unshared-page error,
 * never confused with a capability refusal.
 *
 * The SDK surface is injectable so tests stub it with a fake
 * transport and no network (K063/K065 precedent). Only this module
 * imports `@notionhq/client` (ARC-21).
 */

/** Bounded excerpt returned to the model (CN-07). */
const TEXT_EXCERPT_CHARS = 8000
/** Hard block ceiling while flattening a page tree (CN-07). */
const MAX_BLOCKS = 200
/** Recursion bound for nested blocks (CN-07). */
const MAX_DEPTH = 2
/** Notion rich-text content ceiling per item is 2000 chars; chunk under it. */
const RICH_TEXT_CHUNK = 1900
/** Notion append/create accepts at most 100 child blocks per call. */
const MAX_NEW_BLOCKS = 100

/** Structural slice of the official SDK this connector uses. */
export interface NotionSdkLike {
  search(args: Record<string, unknown>): Promise<unknown>
  pages: {
    create(args: Record<string, unknown>): Promise<unknown>
    retrieve(args: Record<string, unknown>): Promise<unknown>
    update(args: Record<string, unknown>): Promise<unknown>
  }
  blocks: {
    children: {
      list(args: Record<string, unknown>): Promise<unknown>
      append(args: Record<string, unknown>): Promise<unknown>
    }
  }
  databases: {
    retrieve(args: Record<string, unknown>): Promise<unknown>
  }
  dataSources: {
    query(args: Record<string, unknown>): Promise<unknown>
  }
}

export type NotionSdkFactory = (auth: NotionClientAuth) => NotionSdkLike

function defaultFactory(auth: NotionClientAuth): NotionSdkLike {
  return new Client({ auth: auth.accessToken }) as unknown as NotionSdkLike
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Joins a rich-text array (`plain_text`, falling back to `text.content`). */
function richTextOf(value: unknown): string {
  return asArray(value)
    .map((item) => {
      const record = asRecord(item)
      if (!record) return ''
      const plain = str(record.plain_text)
      if (plain) return plain
      const text = asRecord(record.text)
      return text ? (str(text.content) ?? '') : ''
    })
    .join('')
}

function boundText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text
}

/** Flattened plain text for one Notion property value (CN-07). */
function propertyText(value: Record<string, unknown>): string | null {
  const type = typeof value.type === 'string' ? value.type : null
  switch (type) {
    case 'title':
    case 'rich_text':
      return boundText(richTextOf(value[type]), 500) || null
    case 'select':
    case 'status': {
      const inner = asRecord(value[type])
      return inner ? (str(inner.name) ?? null) : null
    }
    case 'multi_select':
      return (
        asArray(value.multi_select)
          .map((item) => str(asRecord(item)?.name) ?? '')
          .filter(Boolean)
          .join(', ') || null
      )
    case 'number':
      return typeof value.number === 'number' ? String(value.number) : null
    case 'checkbox':
      return typeof value.checkbox === 'boolean' ? String(value.checkbox) : null
    case 'url':
    case 'email':
    case 'phone_number':
      return str(value[type as string])
    case 'date': {
      const inner = asRecord(value.date)
      return inner ? str(inner.start) : null
    }
    case 'people':
      return (
        asArray(value.people)
          .map((item) => {
            const person = asRecord(item)
            return str(person?.name) ?? str(person?.id) ?? ''
          })
          .filter(Boolean)
          .join(', ') || null
      )
    case 'relation':
      return (
        asArray(value.relation)
          .map((item) => str(asRecord(item)?.id) ?? '')
          .filter(Boolean)
          .join(', ') || null
      )
    case 'formula': {
      const inner = asRecord(value.formula)
      if (!inner) return null
      const result = inner.string ?? inner.number ?? inner.boolean ?? inner.date
      if (typeof result === 'string' || typeof result === 'number') return String(result)
      if (typeof result === 'boolean') return String(result)
      const date = asRecord(result)
      return date ? str(date.start) : null
    }
    case 'rollup': {
      const inner = asRecord(value.rollup)
      return inner
        ? asArray(inner.array)
            .map((item) => {
              const record = asRecord(item)
              return record ? (propertyText(record) ?? '') : ''
            })
            .filter(Boolean)
            .join(', ') || null
        : null
    }
    case 'files':
      return (
        asArray(value.files)
          .map((item) => str(asRecord(item)?.name) ?? '')
          .filter(Boolean)
          .join(', ') || null
      )
    case 'created_time':
    case 'last_edited_time':
      return str(value[type])
    default:
      return null
  }
}

function propertiesOf(page: Record<string, unknown>): NotionPropertyText[] {
  const properties = asRecord(page.properties)
  if (!properties) return []
  return Object.entries(properties)
    .slice(0, 50)
    .map(([name, raw]) => {
      const value = asRecord(raw) ?? {}
      return {
        name,
        type: typeof value.type === 'string' ? value.type : 'unknown',
        text: propertyText(value),
      }
    })
}

/** Title for search hits: page title property, or a database/data-source title array. */
function titleOf(record: Record<string, unknown>): string | null {
  const properties = asRecord(record.properties)
  if (properties) {
    for (const raw of Object.values(properties)) {
      const value = asRecord(raw)
      if (value?.type === 'title') {
        const text = richTextOf(value.title)
        if (text) return boundText(text, 500)
      }
    }
  }
  const title = richTextOf(record.title)
  return title ? boundText(title, 500) : null
}

function summaryOf(raw: unknown): NotionObjectSummary {
  const record = asRecord(raw) ?? {}
  return {
    id: str(record.id) ?? '',
    object: typeof record.object === 'string' ? record.object : 'page',
    title: titleOf(record),
    url: str(record.url),
    lastEditedTime: str(record.last_edited_time),
    archived: record.archived === true || record.in_trash === true,
  }
}

function detailOf(raw: unknown): NotionPageDetail {
  const record = asRecord(raw) ?? {}
  return { ...summaryOf(record), properties: propertiesOf(record) }
}

/** One block flattened to a single text line (CN-07); `null` when it carries no text. */
function blockLine(block: Record<string, unknown>): string | null {
  const type = typeof block.type === 'string' ? block.type : null
  if (!type) return null
  if (type === 'divider') return '---'
  const inner = asRecord(block[type])
  if (!inner) return null
  if (type === 'child_page' || type === 'child_database') {
    return str(inner.title)
  }
  if (type === 'bookmark') {
    return str(inner.url)
  }
  const text = richTextOf(inner.rich_text)
  if (!text) return null
  switch (type) {
    case 'heading_1':
      return `# ${text}`
    case 'heading_2':
      return `## ${text}`
    case 'heading_3':
      return `### ${text}`
    case 'heading_4':
      return `#### ${text}`
    case 'bulleted_list_item':
      return `- ${text}`
    case 'numbered_list_item':
      return `1. ${text}`
    case 'to_do':
      return `${inner.checked === true ? '[x]' : '[ ]'} ${text}`
    case 'quote':
      return `> ${text}`
    default:
      return text
  }
}

/** User text → bounded paragraph blocks (blank-line separated, chunked). */
function textToBlocks(content: string): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = []
  for (const paragraph of content.split(/\n{2,}/)) {
    const trimmed = paragraph.trim()
    if (!trimmed) continue
    for (let i = 0; i < trimmed.length; i += RICH_TEXT_CHUNK) {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: trimmed.slice(i, i + RICH_TEXT_CHUNK) } }],
        },
      })
      if (blocks.length >= MAX_NEW_BLOCKS) return blocks
    }
  }
  return blocks
}

function richTextRequest(content: string): Record<string, unknown>[] {
  return [{ type: 'text', text: { content } }]
}

/** Maps any SDK failure to the typed contract error; never leaks tokens. */
function toClientError(error: unknown): NotionClientError {
  if (error instanceof NotionClientError) return error
  const record = asRecord(error) ?? {}
  const status = typeof record.status === 'number' ? record.status : 0
  const notionCode = typeof record.code === 'string' ? record.code : null
  return new NotionClientError(status, notionCode)
}

/**
 * The `Client` behind {@link NotionClient} (K067). The SDK factory
 * is injectable for tests; production constructs the official
 * `@notionhq/client` with the per-connection access token.
 */
export default class NotionApiClient extends NotionClient {
  constructor(private makeSdk: NotionSdkFactory = defaultFactory) {
    super()
  }

  private sdk(auth: NotionClientAuth): NotionSdkLike {
    return this.makeSdk(auth)
  }

  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      throw toClientError(error)
    }
  }

  async search(input: {
    auth: NotionClientAuth
    query: string
    objectType?: 'page' | 'data_source' | null
    pageSize: number
  }): Promise<NotionObjectSummary[]> {
    const sdk = this.sdk(input.auth)
    const pageSize = Math.min(100, Math.max(1, Math.floor(input.pageSize) || 1))
    const data = asRecord(
      await this.call(() =>
        sdk.search({
          query: input.query,
          page_size: pageSize,
          ...(input.objectType ? { filter: { property: 'object', value: input.objectType } } : {}),
        })
      )
    )
    return asArray(data?.results).map(summaryOf)
  }

  async readPage(input: {
    auth: NotionClientAuth
    id: string
  }): Promise<{ page: NotionPageDetail; text: string; truncated: boolean }> {
    const sdk = this.sdk(input.auth)
    const page = detailOf(await this.call(() => sdk.pages.retrieve({ page_id: input.id })))
    const budget = { blocks: 0, truncated: false }
    const lines = await this.collectBlocks(sdk, input.id, 0, budget)
    const joined = lines.join('\n')
    const truncated = budget.truncated || joined.length > TEXT_EXCERPT_CHARS
    return {
      page,
      text: boundText(joined, TEXT_EXCERPT_CHARS),
      truncated,
    }
  }

  /** Recursively flattens block children into bounded text lines (CN-07). */
  private async collectBlocks(
    sdk: NotionSdkLike,
    blockId: string,
    depth: number,
    budget: { blocks: number; truncated: boolean }
  ): Promise<string[]> {
    const lines: string[] = []
    let cursor: string | null = null
    do {
      const data = asRecord(
        await this.call(() =>
          sdk.blocks.children.list({
            block_id: blockId,
            page_size: 100,
            ...(cursor ? { start_cursor: cursor } : {}),
          })
        )
      )
      for (const raw of asArray(data?.results)) {
        if (budget.blocks >= MAX_BLOCKS) {
          budget.truncated = true
          return lines
        }
        budget.blocks += 1
        const block = asRecord(raw)
        if (!block) continue
        const line = blockLine(block)
        if (line !== null) lines.push(line)
        if (block.has_children === true && depth < MAX_DEPTH) {
          const childId = str(block.id)
          if (childId) {
            lines.push(...(await this.collectBlocks(sdk, childId, depth + 1, budget)))
          }
        } else if (block.has_children === true) {
          budget.truncated = true
        }
      }
      cursor = str(data?.next_cursor)
    } while (cursor && budget.blocks < MAX_BLOCKS)
    if (cursor) budget.truncated = true
    return lines
  }

  async queryDatabase(input: {
    auth: NotionClientAuth
    databaseId: string
    pageSize: number
  }): Promise<NotionDatabaseRow[]> {
    const sdk = this.sdk(input.auth)
    const pageSize = Math.min(100, Math.max(1, Math.floor(input.pageSize) || 1))
    const querySource = async (dataSourceId: string): Promise<NotionDatabaseRow[]> => {
      const data = asRecord(
        await this.call(() =>
          sdk.dataSources.query({ data_source_id: dataSourceId, page_size: pageSize })
        )
      )
      return asArray(data?.results).map((row) => detailOf(row))
    }
    let database: Record<string, unknown>
    try {
      database =
        asRecord(
          await this.call(() => sdk.databases.retrieve({ database_id: input.databaseId }))
        ) ?? {}
    } catch (error) {
      // The id may already be a data source id (search returns those);
      // try querying it directly before surfacing the unshared error.
      if (error instanceof NotionClientError && error.code === 'NOTION_UNSHARED_PAGE') {
        try {
          return await querySource(input.databaseId)
        } catch {
          throw error
        }
      }
      throw error
    }
    const sources = asArray(database.data_sources)
    const first = sources.length > 0 ? asRecord(sources[0]) : null
    const dataSourceId = first ? str(first.id) : null
    if (!dataSourceId) {
      throw new NotionClientError(400, 'no_data_source')
    }
    return querySource(dataSourceId)
  }

  async createPage(input: {
    auth: NotionClientAuth
    parentId?: string | null
    parentType?: NotionParentType
    titleProperty?: string | null
    title: string
    content?: string | null
  }): Promise<{ id: string; url: string | null; title: string | null }> {
    const sdk = this.sdk(input.auth)
    const parentType = input.parentType ?? 'page'
    const children = input.content ? textToBlocks(input.content) : []
    let args: Record<string, unknown>
    if (parentType === 'workspace') {
      args = {
        parent: { workspace: true },
        properties: { title: { title: richTextRequest(input.title) } },
      }
    } else if (parentType === 'database') {
      args = {
        parent: { database_id: input.parentId ?? '' },
        properties: {
          [input.titleProperty ?? 'Name']: { title: richTextRequest(input.title) },
        },
      }
    } else if (parentType === 'data_source') {
      args = {
        parent: { data_source_id: input.parentId ?? '' },
        properties: {
          [input.titleProperty ?? 'Name']: { title: richTextRequest(input.title) },
        },
      }
    } else {
      args = {
        parent: { page_id: input.parentId ?? '' },
        properties: { title: { title: richTextRequest(input.title) } },
      }
    }
    if (children.length > 0) args.children = children
    const created = summaryOf(await this.call(() => sdk.pages.create(args)))
    return { id: created.id, url: created.url, title: created.title ?? input.title }
  }

  async appendBlocks(input: {
    auth: NotionClientAuth
    pageId: string
    content: string
  }): Promise<{ id: string }> {
    const sdk = this.sdk(input.auth)
    await this.call(() =>
      sdk.blocks.children.append({
        block_id: input.pageId,
        children: textToBlocks(input.content),
      })
    )
    return { id: input.pageId }
  }

  async archivePage(input: {
    auth: NotionClientAuth
    pageId: string
  }): Promise<{ id: string; archived: boolean }> {
    const sdk = this.sdk(input.auth)
    const updated = asRecord(
      await this.call(() => sdk.pages.update({ page_id: input.pageId, archived: true }))
    )
    return { id: str(updated?.id) ?? input.pageId, archived: true }
  }
}
