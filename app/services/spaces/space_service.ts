import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import SpaceRepository from '#repositories/spaces/space_repository'
import EmailVerificationService from '#services/account/email_verification_service'
import ActivityService from '#services/activity/activity_service'
import ResourceLimits from '#contracts/extensions/resource_limits'
import ConversationService from '#services/conversations/conversation_service'
import VaultService from '#services/vault/vault_service'
import GoalService from '#services/tasks/goal_service'
import ReminderService from '#services/schedule/reminder_service'
import MonitorService from '#services/monitoring/monitor_service'
import SpaceReferenceService from '#services/spaces/space_reference_service'
import { isSpaceItemType, type SpaceItemType } from '#models/space_item'
import type Space from '#models/space'
import type SpaceItem from '#models/space_item'
import type { Actor } from '#services/actor'
import SpaceNotFoundException from '#exceptions/spaces/space_not_found_exception'
import SpaceCapExceededException from '#exceptions/spaces/space_cap_exceeded_exception'
import InvalidSpaceRequestException from '#exceptions/spaces/invalid_space_request_exception'

/** Bounded lengths, mirroring the title/text validators (K069 step 7). */
export const SPACE_NAME_MAX_LENGTH = 200
export const SPACE_DESCRIPTION_MAX_LENGTH = 2000

export interface CreateSpaceInput {
  name: string
  description?: string | null
}

export interface UpdateSpaceInput {
  name?: string
  description?: string | null
}

export interface SpaceItemRef {
  itemType: string
  itemId: string
}

/**
 * Metadata-only view of one grouped thing (K069 step 5): display
 * title, status where the owner model has one, and dates — assembled
 * through the owner services. Never secret values or file contents
 * (SCR-02); a vanished item reads `available: false` until the
 * orphan sweep removes its rows.
 *
 * `updatedAt` is each owner model's own last-change instant where
 * the read side carries one. Exception: `vault_file` — the vault
 * resource has no `updatedAt`, so the descriptor proxies it with the
 * trash time (`deletedAt`): a trashed file reports when it was
 * trashed, a live file reports `null`.
 */
export interface SpaceItemDescriptor {
  itemType: SpaceItemType
  itemId: string
  title: string | null
  status: string | null
  createdAt: string | null
  updatedAt: string | null
  available: boolean
}

export interface SpaceView {
  space: Space
  itemCount: number
}

/** Picker bound per item type (K071): the dashboard add-item lists. */
export const SPACE_PICKER_LIMIT_PER_TYPE = 100

/** Minimal space identity for a grouped thing's markers (K071 chip). */
export interface SpaceRef {
  id: string
  name: string
}

function cleanName(raw: string): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || name.length > SPACE_NAME_MAX_LENGTH) {
    throw new InvalidSpaceRequestException('invalid_name')
  }
  return name
}

function cleanDescription(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) {
    return null
  }
  const description = raw.trim()
  if (description.length > SPACE_DESCRIPTION_MAX_LENGTH) {
    throw new InvalidSpaceRequestException('invalid_description')
  }
  return description || null
}

/**
 * Spaces (K069, P023 SPC-01..06): grouping the owner's existing
 * things by reference. Every use case runs in one transaction
 * (T204) with its activity entry (LOG-02); the item is verified
 * through its owner service before grouping (OVR-24) — a foreign or
 * missing item refuses typed and persists nothing. Deleting a space
 * removes only the grouping (SPC-04).
 */
@inject()
export default class SpaceService {
  constructor(
    private spaces: SpaceRepository,
    private activity: ActivityService,
    private resourceLimits: ResourceLimits,
    private conversations: ConversationService,
    private vault: VaultService,
    private goals: GoalService,
    private reminders: ReminderService,
    private monitors: MonitorService,
    private references: SpaceReferenceService,
    private emailVerification: EmailVerificationService
  ) {}

  private decisionSource(actor: Actor): 'user' | 'automatic' {
    return actor.via === 'job' ? 'automatic' : 'user'
  }

  /** SPC-06: the plan cap read at creation (`null` = unlimited). */
  private async maxSpacesFor(actor: Actor): Promise<number | null> {
    const limits = await this.resourceLimits.forActor(actor)
    return limits.maxSpaces ?? null
  }

  async create(actor: Actor, input: CreateSpaceInput): Promise<Space> {
    const name = cleanName(input.name)
    const description = cleanDescription(input.description)
    const cap = await this.maxSpacesFor(actor)
    return db.transaction(async (trx) => {
      if (cap !== null) {
        const actual = await this.spaces.countForUser(actor.userId, trx)
        if (actual >= cap) {
          throw new SpaceCapExceededException(cap, actual)
        }
      }
      const space = await this.spaces.createSpace({ userId: actor.userId, name, description }, trx)
      await this.activity.append(
        actor,
        {
          action: 'space.created',
          decisionSource: this.decisionSource(actor),
          result: 'success',
          service: 'spaces',
          params: { spaceId: space.id },
        },
        trx
      )
      return space
    })
  }

  /** One owned space; foreign/unknown ids 404 (existence hiding). */
  async getForUser(userId: string, spaceId: string): Promise<Space> {
    const space = await this.spaces.findByIdForUser(userId, spaceId)
    if (!space) {
      throw new SpaceNotFoundException()
    }
    return space
  }

  /** The owner's spaces with membership counts (the list rows). */
  async listSpaceViews(userId: string): Promise<SpaceView[]> {
    const [spaces, counts] = await Promise.all([
      this.spaces.findForUser(userId),
      this.spaces.countItemsBySpaceForUser(userId),
    ])
    return spaces.map((space) => ({ space, itemCount: counts[space.id] ?? 0 }))
  }

  async update(actor: Actor, spaceId: string, input: UpdateSpaceInput): Promise<Space> {
    const patch: { name?: string; description?: string | null } = {}
    if (input.name !== undefined) {
      patch.name = cleanName(input.name)
    }
    if (input.description !== undefined) {
      patch.description = cleanDescription(input.description)
    }
    if (Object.keys(patch).length === 0) {
      // Nothing to change: an empty patch would reach Lucid as an
      // empty `.update()` and 500; refuse typed instead.
      throw new InvalidSpaceRequestException('empty_update')
    }
    return db.transaction(async (trx) => {
      const space = await this.spaces.findByIdForUser(actor.userId, spaceId, trx)
      if (!space) {
        throw new SpaceNotFoundException()
      }
      const updated = (await this.spaces.updateSpace(actor.userId, spaceId, patch, trx))!
      await this.activity.append(
        actor,
        {
          action: 'space.updated',
          decisionSource: this.decisionSource(actor),
          result: 'success',
          service: 'spaces',
          params: { spaceId },
        },
        trx
      )
      return updated
    })
  }

  /** Deletes the space row only; the grouped things keep existing (SPC-04). */
  async delete(actor: Actor, spaceId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const space = await this.spaces.findByIdForUser(actor.userId, spaceId, trx)
      if (!space) {
        throw new SpaceNotFoundException()
      }
      await this.spaces.deleteSpace(actor.userId, spaceId, trx)
      await this.activity.append(
        actor,
        {
          action: 'space.deleted',
          decisionSource: this.decisionSource(actor),
          result: 'success',
          service: 'spaces',
          params: { spaceId },
        },
        trx
      )
    })
  }

  /**
   * Resolves one item through its owner service (OVR-24): the raw
   * existence answer plus the metadata descriptor. A vault file
   * still uploading does not exist yet for grouping purposes.
   */
  private async resolveItem(
    userId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<{ exists: boolean; descriptor: SpaceItemDescriptor }> {
    const missing: SpaceItemDescriptor = {
      itemType,
      itemId,
      title: null,
      status: null,
      createdAt: null,
      updatedAt: null,
      available: false,
    }
    switch (itemType) {
      case 'conversation': {
        const conversation = await this.conversations.findConversationForUser(userId, itemId, trx)
        if (!conversation) return { exists: false, descriptor: missing }
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: conversation.title,
            status: conversation.kind,
            createdAt: conversation.createdAt?.toISO() ?? null,
            updatedAt: conversation.lastMessageAt?.toISO() ?? null,
            available: true,
          },
        }
      }
      case 'vault_file': {
        const file = await this.vault.findFileForUser(userId, itemId, trx)
        if (!file) return { exists: false, descriptor: missing }
        const available = file.status !== 'pending_upload'
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: file.name,
            status: file.deletedAt ? 'trashed' : file.status,
            createdAt: file.createdAt,
            updatedAt: file.deletedAt,
            available,
          },
        }
      }
      case 'task': {
        const task = await this.conversations.findTaskForUser(userId, itemId, trx)
        if (!task) return { exists: false, descriptor: missing }
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: task.title,
            status: task.status,
            createdAt: task.createdAt?.toISO() ?? null,
            updatedAt: task.updatedAt?.toISO() ?? null,
            available: true,
          },
        }
      }
      case 'goal': {
        const goal = await this.goals.findForUser(userId, itemId, trx)
        if (!goal) return { exists: false, descriptor: missing }
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: goal.title,
            status: goal.status,
            createdAt: goal.createdAt?.toISO() ?? null,
            updatedAt: goal.updatedAt?.toISO() ?? null,
            available: true,
          },
        }
      }
      case 'reminder': {
        const reminder = await this.reminders.findForUser(userId, itemId, trx)
        if (!reminder) return { exists: false, descriptor: missing }
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: reminder.body,
            status: reminder.status,
            createdAt: reminder.createdAt?.toISO() ?? null,
            updatedAt: reminder.nextFireAt?.toISO() ?? reminder.updatedAt?.toISO() ?? null,
            available: true,
          },
        }
      }
      case 'monitor': {
        const monitor = await this.monitors.findForUser(userId, itemId, trx)
        if (!monitor) return { exists: false, descriptor: missing }
        return {
          exists: true,
          descriptor: {
            ...missing,
            title: this.monitors.labelOf(monitor),
            status: monitor.status,
            createdAt: monitor.createdAt?.toISO() ?? null,
            updatedAt: monitor.updatedAt?.toISO() ?? null,
            available: true,
          },
        }
      }
    }
  }

  /**
   * Groups one owned item into the actor's space (SPC-02, OVR-24):
   * space and item must both belong to the actor — a foreign space
   * 404s, a foreign/missing item refuses typed. A duplicate add is
   * an idempotent no-op success.
   */
  async addItem(
    actor: Actor,
    spaceId: string,
    ref: SpaceItemRef
  ): Promise<{ item: SpaceItem; inserted: boolean }> {
    if (!isSpaceItemType(ref.itemType)) {
      throw new InvalidSpaceRequestException('invalid_item_type')
    }
    const itemType = ref.itemType
    return db.transaction((trx) =>
      this.groupItemInTransaction(actor, spaceId, itemType, ref.itemId, trx)
    )
  }

  /**
   * The grouping step inside a caller-supplied transaction (K071):
   * verify space + item ownership, insert the membership, verify
   * the item resolves, and append the activity entry — all-or-
   * nothing with the caller's writes (e.g. `startSideChat` creates
   * the conversation in the same transaction).
   */
  private async groupItemInTransaction(
    actor: Actor,
    spaceId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx: TransactionClientContract
  ): Promise<{ item: SpaceItem; inserted: boolean }> {
    const space = await this.spaces.findByIdForUser(actor.userId, spaceId, trx)
    if (!space) {
      throw new SpaceNotFoundException()
    }
    const { item, inserted } = await this.spaces.addItem(
      { userId: actor.userId, spaceId, itemType, itemId },
      trx
    )
    if (!inserted) {
      return { item, inserted }
    }
    const resolved = await this.resolveItem(actor.userId, itemType, itemId, trx)
    if (!resolved.exists || !resolved.descriptor.available) {
      // Roll back the tentative membership with the refusal.
      throw new InvalidSpaceRequestException('item_not_found')
    }
    await this.activity.append(
      actor,
      {
        action: 'space.item_added',
        decisionSource: this.decisionSource(actor),
        result: 'success',
        service: 'spaces',
        params: { spaceId, itemType, itemId },
      },
      trx
    )
    return { item, inserted }
  }

  /** Removes one membership; an absent membership is a no-op success. */
  async removeItem(actor: Actor, spaceId: string, ref: SpaceItemRef): Promise<boolean> {
    if (!isSpaceItemType(ref.itemType)) {
      throw new InvalidSpaceRequestException('invalid_item_type')
    }
    const itemType = ref.itemType
    return db.transaction(async (trx) => {
      const space = await this.spaces.findByIdForUser(actor.userId, spaceId, trx)
      if (!space) {
        throw new SpaceNotFoundException()
      }
      const removed = await this.spaces.removeItem(actor.userId, spaceId, itemType, ref.itemId, trx)
      if (removed) {
        await this.activity.append(
          actor,
          {
            action: 'space.item_removed',
            decisionSource: this.decisionSource(actor),
            result: 'success',
            service: 'spaces',
            params: { spaceId, itemType, itemId: ref.itemId },
          },
          trx
        )
      }
      return removed
    })
  }

  /** The space's memberships in added order (owner-only). */
  async listItems(actor: Actor, spaceId: string): Promise<SpaceItem[]> {
    await this.getForUser(actor.userId, spaceId)
    return this.spaces.listItemsForUser(actor.userId, spaceId)
  }

  /**
   * Every space of the owner containing one conversation (K070,
   * SPC-02/03): a conversation may be grouped in several spaces,
   * and a space chat gets each containing space's context.
   */
  async spacesContainingConversation(userId: string, conversationId: string): Promise<Space[]> {
    return this.spaces.findForUserContainingItem(userId, 'conversation', conversationId)
  }

  /** Metadata descriptors for every item in the space (K070/K071). */
  async descriptorsForSpace(actor: Actor, spaceId: string): Promise<SpaceItemDescriptor[]> {
    const items = await this.listItems(actor, spaceId)
    const descriptors: SpaceItemDescriptor[] = []
    for (const item of items) {
      const itemType = item.itemType as SpaceItemType
      const { descriptor } = await this.resolveItem(actor.userId, itemType, item.itemId)
      descriptors.push(descriptor)
    }
    return descriptors
  }

  /**
   * The spaces containing one owned conversation (K071 chip):
   * a foreign/unknown conversation reads as ungrouped (empty list),
   * never as another user's space.
   */
  async spacesForConversation(userId: string, conversationId: string): Promise<SpaceRef[]> {
    const conversation = await this.conversations.findConversationForUser(userId, conversationId)
    if (!conversation) {
      return []
    }
    const spaces = await this.spaces.findSpacesForItemForUser(
      userId,
      'conversation',
      conversationId
    )
    return spaces.map((space) => ({ id: space.id, name: space.name }))
  }

  /**
   * The dashboard add-item candidates (K071): the owner's existing
   * chats, files, tasks and reminders that are not yet grouped in
   * this space, as the same metadata descriptors the detail lists
   * (SPC-02 grouping by reference — never upload/copy). Each type
   * is bounded by {@link SPACE_PICKER_LIMIT_PER_TYPE}; goals and
   * monitors stay chat-only in v1 (screens §3.16 has no such tabs).
   */
  async pickableItemsForSpace(actor: Actor, spaceId: string): Promise<SpaceItemDescriptor[]> {
    const items = await this.listItems(actor, spaceId)
    const grouped = new Set(items.map((item) => `${item.itemType}:${item.itemId}`))
    const [conversations, files, tasks, reminders] = await Promise.all([
      this.conversations.listConversations(actor.userId, {
        kinds: ['main', 'channel', 'side'],
      }),
      this.vault.listFiles(actor, {}),
      this.conversations.listAllTasksForUser(actor.userId),
      this.reminders.listRemindersForUser(actor.userId),
    ])
    const sources: Array<{ itemType: SpaceItemType; ids: string[] }> = [
      { itemType: 'conversation', ids: conversations.map((row) => row.id) },
      { itemType: 'vault_file', ids: files.map((row) => row.id) },
      { itemType: 'task', ids: tasks.map((row) => row.id) },
      { itemType: 'reminder', ids: reminders.map((row) => row.id) },
    ]
    const candidates: SpaceItemDescriptor[] = []
    for (const source of sources) {
      let taken = 0
      for (const itemId of source.ids) {
        if (taken >= SPACE_PICKER_LIMIT_PER_TYPE) {
          break
        }
        if (grouped.has(`${source.itemType}:${itemId}`)) {
          continue
        }
        const { exists, descriptor } = await this.resolveItem(actor.userId, source.itemType, itemId)
        if (exists && descriptor.available) {
          candidates.push(descriptor)
          taken += 1
        }
      }
    }
    return candidates
  }

  /**
   * Starts a new side chat inside the space (K071, SPC-02/SPC-03):
   * creates an ordinary side conversation titled with the space
   * name and groups it — a "space chat" is no new kind (K070).
   */
  async startSideChat(actor: Actor, spaceId: string) {
    await this.emailVerification.assertVerifiedForUser(actor.userId)
    // Creation + grouping are one transaction (K071 review P2): a
    // failure while grouping rolls the new conversation back with
    // it, never leaving an orphaned ungrouped side chat.
    return db.transaction(async (trx) => {
      const space = await this.spaces.findByIdForUser(actor.userId, spaceId, trx)
      if (!space) {
        throw new SpaceNotFoundException()
      }
      const conversation = await this.conversations.createSideConversation(
        actor,
        { title: space.name },
        trx
      )
      await this.groupItemInTransaction(actor, spaceId, 'conversation', conversation.id, trx)
      return conversation
    })
  }

  /**
   * Tx-joining cleanup (database.md §7.2): deletes every membership
   * pointing at `itemId` inside the caller's permanent-removal
   * transaction. Delegates to {@link SpaceReferenceService}, the
   * service owner modules inject (ARC-32 cycle break).
   */
  async removeItemByReference(
    itemType: string,
    itemId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.references.removeItemByReference(itemType, itemId, trx)
  }

  /**
   * Weekly backstop (database.md §7.2): memberships whose item no
   * longer exists for their owner are deleted in one transaction.
   * Returns the number of rows removed.
   */
  async purgeOrphans(): Promise<number> {
    const rows = await this.spaces.listAllItems()
    if (rows.length === 0) {
      return 0
    }
    const checked = new Map<string, boolean>()
    const orphanIds: string[] = []
    for (const row of rows) {
      const itemType = row.itemType as SpaceItemType
      const key = `${row.itemType}:${row.itemId}:${row.userId}`
      let exists = checked.get(key)
      if (exists === undefined) {
        if (isSpaceItemType(row.itemType)) {
          const resolved = await this.resolveItem(row.userId, itemType, row.itemId)
          exists = resolved.exists
        } else {
          exists = false
        }
        checked.set(key, exists)
      }
      if (!exists) {
        orphanIds.push(row.id)
      }
    }
    if (orphanIds.length === 0) {
      return 0
    }
    return db.transaction(async (trx) => this.spaces.deleteItemsByIds(orphanIds, trx))
  }

  /**
   * Tx-joining wipe of every space of the owner (K046 everything
   * erasure): `space_items` cascade with the spaces. No activity
   * here — the erasure writes its single content-free line itself.
   */
  async deleteAllForUserInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    return this.spaces.deleteAllForUser(userId, trx)
  }
}
