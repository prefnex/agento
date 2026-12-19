import { test } from '@japa/runner'
import NotionApiClient, {
  type NotionSdkLike,
} from '#integrations/connectors/notion/notion_api_client'
import { NotionClientError } from '#contracts/notion_client'

/**
 * K067: the real Notion SDK client against a stubbed SDK surface
 * (injected factory, no network): block-tree flattening + bounds,
 * property flattening, database→data-source resolution, and typed
 * error mapping (unshared ≠ permission denied, 429 retryable).
 */

const AUTH = { accessToken: 'workspace-token-1' }

function apiError(status: number, code: string): Error {
  const error = new Error(code) as Error & { status: number; code: string }
  error.status = status
  error.code = code
  return error
}

function rich(text: string) {
  return [{ type: 'text', plain_text: text, text: { content: text } }]
}

function block(id: string, type: string, inner: Record<string, unknown>, hasChildren = false) {
  return { id, type, has_children: hasChildren, [type]: inner }
}

interface CapturedCall {
  method: string
  args: Record<string, unknown>
}

function makeClient(overrides: Partial<NotionSdkLike> = {}): {
  client: NotionApiClient
  calls: CapturedCall[]
} {
  const calls: CapturedCall[] = []
  const record =
    (method: string, result: unknown) =>
    async (args: Record<string, unknown>): Promise<unknown> => {
      calls.push({ method, args })
      return result
    }
  const fake: NotionSdkLike = {
    search: record('search', { results: [] }),
    pages: {
      create: record('pages.create', {
        id: 'new-page',
        object: 'page',
        url: 'https://notion.so/new-page',
        archived: false,
        properties: { title: { type: 'title', title: rich('Created') } },
      }),
      retrieve: record('pages.retrieve', {
        id: 'page-1',
        object: 'page',
        url: 'https://notion.so/page-1',
        last_edited_time: '2026-12-19T00:00:00.000Z',
        archived: false,
        properties: {
          Name: { type: 'title', title: rich('Page One') },
          Status: { type: 'select', select: { name: 'Open' } },
          Count: { type: 'number', number: 42 },
        },
      }),
      update: record('pages.update', { id: 'page-1', archived: true }),
    },
    blocks: {
      children: {
        list: record('blocks.children.list', { results: [] }),
        append: record('blocks.children.append', { results: [] }),
      },
    },
    databases: {
      retrieve: record('databases.retrieve', { id: 'db-1', data_sources: [{ id: 'ds-1' }] }),
    },
    dataSources: {
      query: record('dataSources.query', { results: [] }),
    },
    ...overrides,
  }
  return { client: new NotionApiClient(() => fake), calls }
}

test.group('NotionApiClient (K067)', () => {
  test('search maps filter + trims hits to metadata/title', async ({ assert }) => {
    const captured: Array<Record<string, unknown>> = []
    const { client } = makeClient({
      search: async (args) => {
        captured.push(args)
        return {
          results: [
            {
              id: 'page-1',
              object: 'page',
              url: 'https://notion.so/page-1',
              last_edited_time: '2026-12-19T00:00:00.000Z',
              archived: false,
              properties: { Name: { type: 'title', title: rich('Hello') } },
            },
          ],
        }
      },
    })
    const results = await client.search({
      auth: AUTH,
      query: 'Hello',
      objectType: 'page',
      pageSize: 5,
    })
    assert.deepEqual(captured[0].filter, { property: 'object', value: 'page' })
    assert.equal(captured[0].page_size, 5)
    assert.deepEqual(results, [
      {
        id: 'page-1',
        object: 'page',
        title: 'Hello',
        url: 'https://notion.so/page-1',
        lastEditedTime: '2026-12-19T00:00:00.000Z',
        archived: false,
      },
    ])
  })

  test('readPage flattens block tree (headings, lists, to-do, nested) to bounded text', async ({
    assert,
  }) => {
    const { client } = makeClient({
      blocks: {
        children: {
          list: async (args) => {
            if (args.block_id === 'page-1') {
              return {
                results: [
                  block('b1', 'heading_1', { rich_text: rich('Title') }),
                  block('b2', 'paragraph', { rich_text: rich('First') }),
                  block('b3', 'bulleted_list_item', { rich_text: rich('Item') }, true),
                  block('b4', 'to_do', { rich_text: rich('Done task'), checked: true }),
                  block('b5', 'child_page', { title: 'Sub page' }),
                ],
                has_more: false,
                next_cursor: null,
              }
            }
            return {
              results: [block('b6', 'paragraph', { rich_text: rich('Nested child') })],
              has_more: false,
              next_cursor: null,
            }
          },
          append: async () => ({ results: [] }),
        },
      },
    })
    const { page, text, truncated } = await client.readPage({ auth: AUTH, id: 'page-1' })
    assert.equal(page.title, 'Page One')
    assert.deepEqual(page.properties[1], { name: 'Status', type: 'select', text: 'Open' })
    assert.include(text, '# Title')
    assert.include(text, 'First')
    assert.include(text, '- Item')
    assert.include(text, 'Nested child', 'nested blocks are flattened in')
    assert.include(text, '[x] Done task')
    assert.include(text, 'Sub page')
    assert.isFalse(truncated)
  })

  test('readPage bounds excerpt at 8000 chars and flags truncation', async ({ assert }) => {
    const long = 'x'.repeat(9000)
    const { client } = makeClient({
      blocks: {
        children: {
          list: async () => ({
            results: [block('b1', 'paragraph', { rich_text: rich(long) })],
            has_more: false,
            next_cursor: null,
          }),
          append: async () => ({ results: [] }),
        },
      },
    })
    const { text, truncated } = await client.readPage({ auth: AUTH, id: 'page-1' })
    assert.equal(text.length, 8000)
    assert.isTrue(truncated)
  })

  test('queryDatabase resolves database to its data source and caps rows by page_size', async ({
    assert,
  }) => {
    const queried: Array<Record<string, unknown>> = []
    const { client } = makeClient({
      dataSources: {
        query: async (args) => {
          queried.push(args)
          return {
            results: [
              {
                id: 'row-1',
                object: 'page',
                url: 'https://notion.so/row-1',
                archived: false,
                properties: {
                  Name: { type: 'title', title: rich('Row One') },
                  Owner: { type: 'rich_text', rich_text: rich('Ada') },
                },
              },
            ],
          }
        },
      },
    })
    const rows = await client.queryDatabase({ auth: AUTH, databaseId: 'db-1', pageSize: 10 })
    assert.equal(queried[0].data_source_id, 'ds-1', 'database resolves to its first data source')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].title, 'Row One')
    assert.deepEqual(rows[0].properties[1], { name: 'Owner', type: 'rich_text', text: 'Ada' })
  })

  test('queryDatabase falls back to treating the id as a data source', async ({ assert }) => {
    const { client } = makeClient({
      databases: {
        retrieve: async () => {
          throw apiError(404, 'object_not_found')
        },
      },
      dataSources: {
        query: async () => ({
          results: [
            {
              id: 'row-9',
              object: 'page',
              archived: false,
              properties: { Name: { type: 'title', title: rich('Direct') } },
            },
          ],
        }),
      },
    })
    const rows = await client.queryDatabase({ auth: AUTH, databaseId: 'ds-9', pageSize: 5 })
    assert.equal(rows[0].id, 'row-9')
  })

  test('error mapping: object_not_found is unshared, restricted_resource is permission denied, 429 retryable', async ({
    assert,
  }) => {
    const unshared = makeClient({
      pages: {
        create: async () => ({}),
        retrieve: async () => {
          throw apiError(404, 'object_not_found')
        },
        update: async () => ({}),
      },
    })
    let caught: unknown = null
    try {
      await unshared.client.readPage({ auth: AUTH, id: 'nope' })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, NotionClientError)
    assert.equal((caught as NotionClientError).code, 'NOTION_UNSHARED_PAGE')
    assert.include((caught as NotionClientError).message, 'not shared')
    assert.isFalse((caught as NotionClientError).retryable)

    const denied = makeClient({
      search: async () => {
        throw apiError(403, 'restricted_resource')
      },
    })
    caught = null
    try {
      await denied.client.search({ auth: AUTH, query: 'x', pageSize: 5 })
    } catch (error) {
      caught = error
    }
    assert.equal((caught as NotionClientError).code, 'NOTION_PERMISSION_DENIED')
    assert.notEqual(
      (caught as NotionClientError).code,
      'NOTION_UNSHARED_PAGE',
      'capability refusal stays distinct from unshared'
    )

    const limited = makeClient({
      search: async () => {
        throw apiError(429, 'rate_limited')
      },
    })
    caught = null
    try {
      await limited.client.search({ auth: AUTH, query: 'x', pageSize: 5 })
    } catch (error) {
      caught = error
    }
    assert.equal((caught as NotionClientError).code, 'NOTION_RATE_LIMITED')
    assert.isTrue((caught as NotionClientError).retryable)
  })

  test('createPage sends parent + title property + content blocks; archive sends archived:true', async ({
    assert,
  }) => {
    const created: Array<Record<string, unknown>> = []
    const archived: Array<Record<string, unknown>> = []
    const appended: Array<Record<string, unknown>> = []
    const { client } = makeClient({
      pages: {
        create: async (args) => {
          created.push(args)
          return { id: 'new-page', object: 'page', url: 'u', properties: {} }
        },
        retrieve: async () => ({}),
        update: async (args) => {
          archived.push(args)
          return { id: 'page-1', archived: true }
        },
      },
      blocks: {
        children: {
          list: async () => ({ results: [] }),
          append: async (args) => {
            appended.push(args)
            return { results: [] }
          },
        },
      },
    })
    const page = await client.createPage({
      auth: AUTH,
      parentId: 'parent-1',
      parentType: 'page',
      title: 'New Page',
      content: 'Body text',
    })
    assert.equal(page.id, 'new-page')
    assert.deepEqual(created[0].parent, { page_id: 'parent-1' })
    assert.equal(
      ((created[0].properties as Record<string, unknown>).title as Record<string, unknown>)
        .title !== undefined,
      true
    )
    const children = created[0].children as Array<Record<string, unknown>>
    assert.equal(children.length, 1)
    assert.equal(children[0].type, 'paragraph')

    await client.appendBlocks({ auth: AUTH, pageId: 'page-1', content: 'More' })
    assert.equal(appended[0].block_id, 'page-1')

    const result = await client.archivePage({ auth: AUTH, pageId: 'page-1' })
    assert.deepEqual(archived[0], { page_id: 'page-1', archived: true })
    assert.isTrue(result.archived)
  })
})
