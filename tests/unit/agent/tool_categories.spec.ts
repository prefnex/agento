import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import AssistantToolRegistry from '#agent/tools/registry'
import { LoadToolsTool } from '#agent/tools/load_tools'
import { ReactToMessageTool, REACT_TO_MESSAGE_TOOL_NAME } from '#agent/tools/reaction_tools'
import { ForgetTool, resolveForgetToolDepsFromContainer } from '#agent/tools/forget_tool'
import {
  UpdateAssistantProfileTool,
  resolvePersonalizationToolDepsFromContainer,
} from '#agent/tools/personalization_tools'
import {
  FindVaultFilesTool,
  ReadVaultFileTool,
  SaveAttachmentToVaultTool,
  SendVaultFileTool,
  resolveVaultFileToolDepsFromContainer,
} from '#agent/tools/vault_file_tools'
import { createTaskTools, resolveTaskToolDepsFromContainer } from '#agent/tools/task_tools'
import {
  createReminderTools,
  resolveReminderToolDepsFromContainer,
} from '#agent/tools/reminder_tools'
import { createMonitorTools, resolveMonitorToolDepsFromContainer } from '#agent/tools/monitor_tools'
import { createSpaceTools, resolveSpaceToolDepsFromContainer } from '#agent/tools/spaces_tools'
import {
  createConnectionTools,
  resolveConnectionToolDepsFromContainer,
} from '#agent/tools/connection_tools'
import { createGmailTools, resolveGmailToolDepsFromContainer } from '#agent/tools/gmail_tools'
import {
  createCalendarTools,
  resolveCalendarToolDepsFromContainer,
} from '#agent/tools/calendar_tools'
import { createDriveTools, resolveDriveToolDepsFromContainer } from '#agent/tools/drive_tools'
import { createNotionTools, resolveNotionToolDepsFromContainer } from '#agent/tools/notion_tools'
import {
  createFacebookTools,
  resolveFacebookToolDepsFromContainer,
} from '#agent/tools/facebook_tools'
import {
  DEFAULT_PINNED_TOOLS,
  LOAD_TOOLS_TOOL_NAME,
  TOOL_CATEGORIES_BY_ID,
  isKnownToolCategory,
  isToolCategoryExempt,
  type AssistantTool,
  type ToolCategoryId,
} from '#contracts/assistant_tool'
import type MessageReactionService from '#services/conversations/message_reaction_service'

function fakeTool(
  name: string,
  category: ToolCategoryId,
  options: {
    summary?: string
    isAvailable?: AssistantTool['isAvailable']
  } = {}
): AssistantTool {
  return {
    name,
    category,
    summary: options.summary ?? `Summary for ${name}`,
    description: `Full description for ${name}`,
    sensitive: false,
    execution: 'inline',
    parametersSchema: { type: 'object', properties: {}, additionalProperties: false },
    parametersValidator: vine.create({}),
    ...(options.isAvailable ? { isAvailable: options.isAvailable } : {}),
    async execute() {
      return { ok: true }
    },
  }
}

test.group('K086 tool categories and load_tools registry', () => {
  test('AC1: every registered non-proactive production tool has a category from the catalog and a summary', async ({
    assert,
  }) => {
    // Check the live container-booted registry first.
    const bootedRegistry = await app.container.make(AssistantToolRegistry)
    assert.isDefined(bootedRegistry.get(LOAD_TOOLS_TOOL_NAME))
    assert.isDefined(bootedRegistry.get(REACT_TO_MESSAGE_TOOL_NAME))
    for (const tool of bootedRegistry.list()) {
      if (isToolCategoryExempt(tool)) {
        continue
      }
      assert.isDefined(tool.category, `${tool.name} must declare a category`)
      assert.isTrue(
        isKnownToolCategory(tool.category!),
        `${tool.name} category "${tool.category}" must be in TOOL_CATEGORY_CATALOG`
      )
      assert.isTrue(
        typeof tool.summary === 'string' && tool.summary.trim().length > 0,
        `${tool.name} must declare a non-empty summary`
      )
    }

    // Also instantiate EVERY tool factory (including all connector tools enabled)
    // and register them into a fresh registry to verify 100% of production tools.
    const allTools: AssistantTool[] = [
      new ForgetTool(resolveForgetToolDepsFromContainer),
      new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer),
      new FindVaultFilesTool(resolveVaultFileToolDepsFromContainer),
      new ReadVaultFileTool(resolveVaultFileToolDepsFromContainer),
      new SaveAttachmentToVaultTool(resolveVaultFileToolDepsFromContainer),
      new SendVaultFileTool(resolveVaultFileToolDepsFromContainer),
      ...createTaskTools(resolveTaskToolDepsFromContainer),
      ...createReminderTools(resolveReminderToolDepsFromContainer),
      ...createMonitorTools(resolveMonitorToolDepsFromContainer),
      ...createSpaceTools(resolveSpaceToolDepsFromContainer),
      ...createConnectionTools(resolveConnectionToolDepsFromContainer),
      ...createGmailTools(resolveGmailToolDepsFromContainer, true),
      ...createCalendarTools(resolveCalendarToolDepsFromContainer, true),
      ...createDriveTools(resolveDriveToolDepsFromContainer, true),
      ...createNotionTools(resolveNotionToolDepsFromContainer, true),
      ...createFacebookTools(resolveFacebookToolDepsFromContainer, true),
      new ReactToMessageTool(async () => ({ reactions: {} as MessageReactionService }), {
        telegram: ['👍'],
      }),
      new LoadToolsTool(),
    ]

    const fullRegistry = new AssistantToolRegistry()
    for (const tool of allTools) {
      fullRegistry.register(tool)
    }

    const categorized = fullRegistry.list().filter((tool) => !isToolCategoryExempt(tool))
    assert.equal(categorized.length, 58)
    for (const tool of categorized) {
      assert.isTrue(
        tool.category !== undefined && isKnownToolCategory(tool.category),
        `${tool.name} must belong to a known category`
      )
      assert.isTrue(
        typeof tool.summary === 'string' && tool.summary.trim().length > 0,
        `${tool.name} must have a summary`
      )
    }
    // Every default pinned tool must exist by exact name in the full registry.
    for (const pinnedName of DEFAULT_PINNED_TOOLS) {
      assert.isDefined(fullRegistry.get(pinnedName), `default pinned tool ${pinnedName} must exist`)
    }
  })

  test('AC2: load_tools description lists per available category its purpose and each available tool with summary', ({
    assert,
  }) => {
    const registry = new AssistantToolRegistry()
    registry.register(
      fakeTool('gmail_search', 'gmail', { summary: 'Search Gmail messages by query' })
    )
    registry.register(fakeTool('gmail_read', 'gmail', { summary: 'Read a Gmail message by id' }))
    registry.register(fakeTool('create_reminder', 'reminders', { summary: 'Create a reminder' }))
    registry.register(new LoadToolsTool(async () => ({ registry })))

    const defs = registry.definitions({ channel: null }, new Set(), ['create_reminder'])
    const loadDef = defs.find((entry) => entry.name === LOAD_TOOLS_TOOL_NAME)
    assert.exists(loadDef)

    const remindersPurpose = TOOL_CATEGORIES_BY_ID.get('reminders')!.purpose
    const gmailPurpose = TOOL_CATEGORIES_BY_ID.get('gmail')!.purpose
    assert.include(
      loadDef!.description,
      `reminders — ${remindersPurpose}: create_reminder (Create a reminder)`
    )
    assert.include(
      loadDef!.description,
      `gmail — ${gmailPurpose}: gmail_search (Search Gmail messages by query), gmail_read (Read a Gmail message by id)`
    )

    const props = loadDef!.parametersSchema.properties as {
      categories: { items: { enum: string[] } }
    }
    assert.deepEqual(props.categories.items.enum, ['reminders', 'gmail'])
  })

  test('AC3 + AC6: plain turn offers proactive (react_to_message first on Telegram) + pinned + load_tools, omitting non-loaded categories and unavailable pinned tools', ({
    assert,
  }) => {
    const registry = new AssistantToolRegistry()
    registry.register(fakeTool('create_reminder', 'reminders'))
    registry.register(fakeTool('gmail_search', 'gmail'))
    registry.register(fakeTool('gmail_send', 'gmail'))
    registry.register(
      fakeTool('channel_only_tool', 'tasks', {
        isAvailable: (turn) => turn.channel === 'slack',
      })
    )
    registry.register(
      new ReactToMessageTool(async () => ({ reactions: {} as MessageReactionService }), {
        telegram: ['👍'],
      })
    )
    registry.register(new LoadToolsTool(async () => ({ registry })))

    const defs = registry.definitions({ channel: 'telegram' }, new Set(), [
      'create_reminder',
      'channel_only_tool',
      'does_not_exist',
    ])
    const names = defs.map((entry) => entry.name)
    assert.deepEqual(names, [REACT_TO_MESSAGE_TOOL_NAME, 'create_reminder', LOAD_TOOLS_TOOL_NAME])
    assert.notInclude(names, 'gmail_search')
    assert.notInclude(names, 'gmail_send')
    assert.notInclude(names, 'channel_only_tool')

    // Once 'gmail' is loaded, gmail tools appear after load_tools in registration order.
    const afterLoad = registry.definitions({ channel: 'telegram' }, new Set(['gmail']), [
      'create_reminder',
    ])
    assert.deepEqual(
      afterLoad.map((entry) => entry.name),
      [
        REACT_TO_MESSAGE_TOOL_NAME,
        'create_reminder',
        LOAD_TOOLS_TOOL_NAME,
        'gmail_search',
        'gmail_send',
      ]
    )
  })

  test('AC7: a category with all tools unavailable is not listed in load_tools description or validator', async ({
    assert,
  }) => {
    const registry = new AssistantToolRegistry()
    registry.register(fakeTool('gmail_search', 'gmail', { summary: 'Search mail' }))
    registry.register(
      fakeTool('calendar_list_events', 'calendar', {
        summary: 'List events',
        isAvailable: () => false,
      })
    )
    const loadTool = new LoadToolsTool(async () => ({ registry }))
    registry.register(loadTool)

    const turn = { channel: 'telegram' as const }
    const defs = registry.definitions(turn, new Set(), [])
    const loadDef = defs.find((entry) => entry.name === LOAD_TOOLS_TOOL_NAME)!
    assert.include(loadDef.description, 'gmail — ')
    assert.notInclude(loadDef.description, 'calendar')

    const props = loadDef.parametersSchema.properties as {
      categories: { items: { enum: string[] } }
    }
    assert.deepEqual(props.categories.items.enum, ['gmail'])

    const validator = loadTool.parametersValidatorFor({
      ...turn,
      availableCategories: registry.availableCategories(turn),
    })
    await assert.rejects(() => validator.validate({ categories: ['calendar'] }))
    const valid = await validator.validate({ categories: ['gmail'] })
    assert.deepEqual(valid, { categories: ['gmail'] })
  })

  test('AC11: registering a non-exempt tool with no category or an unknown category throws', ({
    assert,
  }) => {
    const registry = new AssistantToolRegistry()
    assert.throws(() => {
      registry.register({
        name: 'missing_category_tool',
        description: 'no category',
        sensitive: false,
        execution: 'inline',
        parametersSchema: { type: 'object' },
        parametersValidator: vine.create({}),
        async execute() {
          return {}
        },
      })
    }, /known category/)

    assert.throws(() => {
      registry.register({
        name: 'unknown_category_tool',
        category: 'bogus_category' as ToolCategoryId,
        description: 'unknown category',
        sensitive: false,
        execution: 'inline',
        parametersSchema: { type: 'object' },
        parametersValidator: vine.create({}),
        async execute() {
          return {}
        },
      })
    }, /known category/)

    // Exempt tools (proactive promptHint tool and load_tools) register without a category.
    registry.register(
      new ReactToMessageTool(async () => ({ reactions: {} as MessageReactionService }), {
        telegram: ['👍'],
      })
    )
    registry.register(new LoadToolsTool(async () => ({ registry })))
    assert.isDefined(registry.get(REACT_TO_MESSAGE_TOOL_NAME))
    assert.isDefined(registry.get(LOAD_TOOLS_TOOL_NAME))
  })
})
