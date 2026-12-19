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
/** Hard total-row ceiling across all data sources of a database (K067-R4). */
const MAX_TOTAL_ROWS = 100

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
    retrieve(args: Record<string, unknown>): Promise<unknown>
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

/**
 * Splits text into ≤`maxUnits` UTF-16-unit chunks on CODE-POINT
 * boundaries (K067-R3): spreading a string iterates code points,
 * so surrogate pairs (emoji etc.) are never split across chunks.
 */
function chunkByCodePoints(text: string, maxUnits: number): string[] {
  const chunks: string[] = []
  let current = ''
  for (const codePoint of text) {
    if (current.length > 0 && current.length + codePoint.length > maxUnits) {
      chunks.push(current)
      current = codePoint
    } else {
      current += codePoint
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/**
 * User text → paragraph blocks under the 100-block write cap, with
 * honest truncation disclosure (K067-R3): blocks past the cap are
 * counted in `droppedBlocks`, never silently lost.
 */
function textToBlocks(content: string): {
  blocks: Record<string, unknown>[]
  droppedBlocks: number
} {
  const planned: Record<string, unknown>[] = []
  for (const paragraph of content.split(/\n{2,}/)) {
    const trimmed = paragraph.trim()
    if (!trimmed) continue
    for (const chunk of chunkByCodePoints(trimmed, RICH_TEXT_CHUNK)) {
      planned.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: chunk } }],
        },
      })
    }
  }
  return {
    blocks: planned.slice(0, MAX_NEW_BLOCKS),
    droppedBlocks: Math.max(0, planned.length - MAX_NEW_BLOCKS),
  }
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
    // K067-R5: ONE shared budget (blocks + chars) is decremented as
    // each line is emitted during the walk; hitting either bound
    // stops the walk early instead of post-hoc slicing.
    const budget = { blocks: 0, chars: TEXT_EXCERPT_CHARS, truncated: false }
    const lines = await this.collectBlocks(sdk, input.id, 0, budget)
    return { page, text: lines.join('\n'), truncated: budget.truncated }
  }

  /** Appends one line against the shared char budget (K067-R5); false when exhausted. */
  private pushLine(
    lines: string[],
    line: string,
    budget: { blocks: number; chars: number; truncated: boolean }
  ): boolean {
    if (budget.chars <= 0) {
      budget.truncated = true
      return false
    }
    // The '\n' join separator costs 1 unit except before the first line.
    const separator = lines.length > 0 ? 1 : 0
    if (line.length + separator > budget.chars) {
      const room = Math.max(0, budget.chars - separator)
      let head = ''
      for (const codePoint of line) {
        if (head.length + codePoint.length > room) break
        head += codePoint
      }
      lines.push(head)
      budget.chars = 0
      budget.truncated = true
      return false
    }
    lines.push(line)
    budget.chars -= line.length + separator
    return true
  }

  /** Recursively flattens block children into bounded text lines (CN-07). */
  private async collectBlocks(
    sdk: NotionSdkLike,
    blockId: string,
    depth: number,
    budget: { blocks: number; chars: number; truncated: boolean }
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
        if (budget.blocks >= MAX_BLOCKS || budget.chars <= 0) {
          budget.truncated = true
          return lines
        }
        budget.blocks += 1
        const block = asRecord(raw)
        if (!block) continue
        const line = blockLine(block)
        if (line !== null && !this.pushLine(lines, line, budget)) {
          return lines
        }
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
    } while (cursor && budget.blocks < MAX_BLOCKS && budget.chars > 0)
    if (cursor) budget.truncated = true
    return lines
  }

  /**
   * Resolves a database id to ALL its data-source ids (K067-R2/R4);
   * the id may already BE a data source (search returns those), in
   * which case the direct fallback in {@link queryDatabase} handles
   * it. Throws the typed unshared error when neither works.
   */
  private async resolveDataSourceIds(sdk: NotionSdkLike, databaseId: string): Promise<string[]> {
    const database =
      asRecord(await this.call(() => sdk.databases.retrieve({ database_id: databaseId }))) ?? {}
    return asArray(database.data_sources)
      .map((source) => str(asRecord(source)?.id))
      .filter((id): id is string => id !== null)
  }

  async queryDatabase(input: {
    auth: NotionClientAuth
    databaseId: string
    pageSize: number
  }): Promise<{ rows: NotionDatabaseRow[]; sourcesQueried: number; truncated: boolean }> {
    const sdk = this.sdk(input.auth)
    const pageSize = Math.min(100, Math.max(1, Math.floor(input.pageSize) || 1))
    const querySource = async (
      dataSourceId: string
    ): Promise<{ rows: NotionDatabaseRow[]; hasMore: boolean }> => {
      const data = asRecord(
        await this.call(() =>
          sdk.dataSources.query({ data_source_id: dataSourceId, page_size: pageSize })
        )
      )
      return {
        rows: asArray(data?.results).map((row) => detailOf(row)),
        hasMore: data?.has_more === true,
      }
    }
    let sourceIds: string[]
    try {
      sourceIds = await this.resolveDataSourceIds(sdk, input.databaseId)
    } catch (error) {
      // The id may already be a data source id (search returns those);
      // try querying it directly before surfacing the unshared error.
      // K067-R6: when the direct attempt also fails, ITS error wins
      // when it is retryable (429/5xx/timeout) or a permission
      // refusal — those say more than the original 404; otherwise
      // the original unshared error is the honest answer.
      if (error instanceof NotionClientError && error.code === 'NOTION_UNSHARED_PAGE') {
        try {
          const direct = await querySource(input.databaseId)
          return { rows: direct.rows, sourcesQueried: 1, truncated: direct.hasMore }
        } catch (second) {
          if (
            second instanceof NotionClientError &&
            (second.retryable || second.code === 'NOTION_PERMISSION_DENIED')
          ) {
            throw second
          }
          throw error
        }
      }
      throw error
    }
    if (sourceIds.length === 0) {
      throw new NotionClientError(400, 'no_data_source')
    }
    // K067-R4: query EVERY data source, stopping at the total-row
    // cap; disclose how many were queried and whether bounds cut in.
    const rows: NotionDatabaseRow[] = []
    let sourcesQueried = 0
    let truncated = false
    for (const sourceId of sourceIds) {
      if (rows.length >= MAX_TOTAL_ROWS) {
        truncated = true
        break
      }
      const result = await querySource(sourceId)
      sourcesQueried += 1
      if (result.hasMore) truncated = true
      const room = MAX_TOTAL_ROWS - rows.length
      if (result.rows.length > room) truncated = true
      rows.push(...result.rows.slice(0, room))
    }
    if (sourcesQueried < sourceIds.length) truncated = true
    return { rows, sourcesQueried, truncated }
  }

  /**
   * Title-typed property name of a data source, from its schema
   * (K067-R1). A schema that cannot be read or has no title
   * property is a typed error naming the remedy (pass
   * `titleProperty` explicitly), never a guessed `'Name'`.
   */
  private async resolveTitleProperty(
    sdk: NotionSdkLike,
    dataSourceId: string,
    override: string | null | undefined
  ): Promise<string> {
    if (override) return override
    let schema: Record<string, unknown>
    try {
      schema =
        asRecord(
          await this.call(() => sdk.dataSources.retrieve({ data_source_id: dataSourceId }))
        ) ?? {}
    } catch (error) {
      // An unshared/inaccessible data source keeps its distinct
      // typed error; any other schema failure names the remedy.
      if (error instanceof NotionClientError && error.code === 'NOTION_UNSHARED_PAGE') {
        throw error
      }
      throw new NotionClientError(400, 'no_title_property')
    }
    const properties = asRecord(schema.properties)
    if (properties) {
      for (const [name, raw] of Object.entries(properties)) {
        if (asRecord(raw)?.type === 'title') return name
      }
    }
    throw new NotionClientError(400, 'no_title_property')
  }

  /** First data-source id for a database parent, with the direct-id fallback (K067-R2). */
  private async resolveFirstDataSourceId(sdk: NotionSdkLike, databaseId: string): Promise<string> {
    try {
      const ids = await this.resolveDataSourceIds(sdk, databaseId)
      if (ids.length > 0) return ids[0]
      return databaseId
    } catch (error) {
      // A search-returned data-source id is not a database id: when
      // databases.retrieve says not found, treat the id as the data
      // source itself (schema lookup proves it); other errors stand.
      if (error instanceof NotionClientError && error.code === 'NOTION_UNSHARED_PAGE') {
        return databaseId
      }
      throw error
    }
  }

  async createPage(input: {
    auth: NotionClientAuth
    parentId?: string | null
    parentType?: NotionParentType
    titleProperty?: string | null
    title: string
    content?: string | null
  }): Promise<{
    id: string
    url: string | null
    title: string | null
    truncated: boolean
    droppedBlocks: number
  }> {
    const sdk = this.sdk(input.auth)
    const parentType = input.parentType ?? 'page'
    const { blocks: children, droppedBlocks } = input.content
      ? textToBlocks(input.content)
      : { blocks: [], droppedBlocks: 0 }
    let args: Record<string, unknown>
    if (parentType === 'workspace') {
      args = {
        parent: { workspace: true },
        properties: { title: { title: richTextRequest(input.title) } },
      }
    } else if (parentType === 'database' || parentType === 'data_source') {
      // K067-R1/R2: resolve database→data source, then the
      // title-typed property from that data source's schema —
      // never a guessed property name. A data_source parent (or a
      // search-returned data-source id passed as a database) skips
      // straight to its own schema.
      const parentId = input.parentId ?? ''
      const dataSourceId =
        parentType === 'data_source' ? parentId : await this.resolveFirstDataSourceId(sdk, parentId)
      const titleProperty = await this.resolveTitleProperty(sdk, dataSourceId, input.titleProperty)
      args = {
        parent:
          parentType === 'data_source'
            ? { data_source_id: parentId }
            : { data_source_id: dataSourceId },
        properties: {
          [titleProperty]: { title: richTextRequest(input.title) },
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
    return {
      id: created.id,
      url: created.url,
      title: created.title ?? input.title,
      truncated: droppedBlocks > 0,
      droppedBlocks,
    }
  }

  async appendBlocks(input: {
    auth: NotionClientAuth
    pageId: string
    content: string
  }): Promise<{ id: string; truncated: boolean; droppedBlocks: number }> {
    const sdk = this.sdk(input.auth)
    const { blocks, droppedBlocks } = textToBlocks(input.content)
    await this.call(() =>
      sdk.blocks.children.append({
        block_id: input.pageId,
        children: blocks,
      })
    )
    return { id: input.pageId, truncated: droppedBlocks > 0, droppedBlocks }
  }

  async archivePage(input: {
    auth: NotionClientAuth
    pageId: string
  }): Promise<{ id: string; archived: boolean }> {
    const sdk = this.sdk(input.auth)
    // K067-R8: `in_trash` is the current API field; `archived` is deprecated.
    const updated = asRecord(
      await this.call(() => sdk.pages.update({ page_id: input.pageId, in_trash: true }))
    )
    return { id: str(updated?.id) ?? input.pageId, archived: true }
  }
}
