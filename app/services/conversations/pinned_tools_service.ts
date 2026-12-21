import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import AssistantToolRegistry from '#agent/tools/registry'
import { DEFAULT_PINNED_TOOLS, LOAD_TOOLS_TOOL_NAME } from '#contracts/assistant_tool'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import RunRepository from '#repositories/conversations/run_repository'

const PINNED_LOOKBACK_DAYS = 30
const PINNED_TOOLS_LIMIT = 5

/**
 * Per-user pinned tools service (K086, AG-19): returns up to 5 of the
 * user's most-called tools over the last 30 days, cached once per day
 * in {@link PinnedToolsStore}. Falls back to
 * {@link DEFAULT_PINNED_TOOLS} when the user has no recent history.
 * Availability filtering for the current turn happens in
 * `AssistantToolRegistry.definitions(...)`.
 */
@inject()
export default class PinnedToolsService {
  private nowFn: () => number = () => Date.now()

  constructor(
    private runRepository: RunRepository,
    private store: PinnedToolsStore,
    private toolRegistry: AssistantToolRegistry
  ) {}

  /** Test seam: fake wall clock for daily cache-key and 30-day window tests. */
  setClockForTesting(nowFn: () => number): () => void {
    const previous = this.nowFn
    this.nowFn = nowFn
    return () => {
      this.nowFn = previous
    }
  }

  async getPinnedTools(userId: string): Promise<string[]> {
    const now = DateTime.fromMillis(this.nowFn(), { zone: 'utc' })
    const todayKey = now.toISODate() ?? now.toFormat('yyyy-MM-dd')

    let cached: string[] | null = null
    try {
      cached = await this.store.get(userId, todayKey)
    } catch (error) {
      logger.use('app').warn(
        {
          userId,
          reason: 'pinned_tools_store_read_failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Pinned tools cache read failed; recomputing from history'
      )
    }

    if (cached !== null) {
      return cached.length > 0 ? cached : [...DEFAULT_PINNED_TOOLS]
    }

    const since = now.minus({ days: PINNED_LOOKBACK_DAYS })
    const top = await this.runRepository.topToolNamesForUserSince(userId, since, {
      limit: PINNED_TOOLS_LIMIT,
      exclude: this.exemptToolNames(),
    })

    try {
      await this.store.set(userId, todayKey, top)
    } catch (error) {
      logger.use('app').warn(
        {
          userId,
          reason: 'pinned_tools_store_write_failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Pinned tools cache write failed; continuing with computed list'
      )
    }

    return top.length > 0 ? top : [...DEFAULT_PINNED_TOOLS]
  }

  /**
   * Meta-tool (`load_tools`) and proactive (`promptHint`) tools always
   * appear in their own registry slots, so they must not consume one
   * of the user's 5 pinned slots.
   */
  private exemptToolNames(): string[] {
    const names = new Set<string>([LOAD_TOOLS_TOOL_NAME])
    for (const tool of this.toolRegistry.list()) {
      if (tool.promptHint) {
        names.add(tool.name)
      }
    }
    return [...names]
  }
}
