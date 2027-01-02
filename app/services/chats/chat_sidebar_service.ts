import { inject } from '@adonisjs/core'
import ActivityService from '#services/activity/activity_service'
import ApprovalService from '#services/approvals/approval_service'
import MemoryService from '#services/memory/memory_service'
import AssistantDocumentService, {
  type AssistantDocumentAuthor,
} from '#services/personalization/assistant_document_service'
import type { AssistantDocumentKind } from '#services/personalization/assistant_document_kinds'
import WelcomeService, { type WelcomeView } from '#services/personalization/welcome_service'
import ReminderService from '#services/schedule/reminder_service'

const REMINDERS_SHOWN = 8
const ACTIVITY_SHOWN = 5
const KNOWN_SHOWN = 3

export type ChatSidebarReminder = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
}

export type ChatSidebarActivity = {
  id: string
  action: string
  occurredAt: string | null
}

export type ChatSidebarMemory = {
  counts: { fact: number; person: number; commitment: number; preference: number }
  /** The newest things he remembers about the user. */
  known: string[]
  latest: {
    id: string
    content: string
    type: string
    pending: boolean
    createdAt: string
  } | null
}

export type ChatSidebarDocument = {
  kind: AssistantDocumentKind
  excerpt: string
  author: AssistantDocumentAuthor
  updatedAt: string | null
}

export type ChatSidebar = {
  upcomingReminders: ChatSidebarReminder[]
  recentActivity: ChatSidebarActivity[]
  pendingApprovalsCount: number
  memorySummary: ChatSidebarMemory
  assistantDocuments: ChatSidebarDocument[]
  welcome: WelcomeView
}

const MOST_EXCERPT_CHARACTERS = 120

/** The first line of a document that says something, without its Markdown marks. */
function excerptOf(content: string): string {
  const lines = content.split('\n').map((line) => line.trim())
  const line = lines.find((text) => text && !text.startsWith('#')) ?? lines.find(Boolean) ?? ''
  const text = line.replace(/^(#+|[-*])\s+/, '').replace(/\*/g, '')
  return text.length > MOST_EXCERPT_CHARACTERS
    ? `${text.slice(0, MOST_EXCERPT_CHARACTERS).trimEnd()}…`
    : text
}

function valueOf<T>(result: PromiseSettledResult<T[]>): T[] {
  return result.status === 'fulfilled' ? result.value : []
}

/**
 * The panel beside the chat: the nearest reminders, the latest activity,
 * how many approvals wait, a memory summary
 * and what the assistant's documents say. A part that fails to
 * load is empty, so it never takes the chat down with it.
 */
@inject()
export default class ChatSidebarService {
  constructor(
    private reminders: ReminderService,
    private activity: ActivityService,
    private approvals: ApprovalService,
    private memory: MemoryService,
    private documents: AssistantDocumentService,
    private welcome: WelcomeService
  ) {}

  async forUser(userId: string): Promise<ChatSidebar> {
    const [
      reminders,
      activity,
      waitingApprovals,
      savedMemories,
      pendingMemories,
      documents,
      welcome,
    ] = await Promise.allSettled([
      this.reminders.listRemindersForUser(userId),
      this.activity.listForUser(userId),
      this.approvals.countPendingApprovalsForUser(userId),
      this.memory.listSaved(userId),
      this.memory.listPending(userId),
      this.documents.list(userId).then((list) => list.documents),
      this.welcome.view(userId),
    ])

    const saved = valueOf(savedMemories)
    const counts = { fact: 0, person: 0, commitment: 0, preference: 0 }
    for (const { type } of saved) {
      if (Object.hasOwn(counts, type)) {
        counts[type as keyof typeof counts] += 1
      }
    }
    // A memory waiting for the user's decision comes before a saved one.
    const pending = valueOf(pendingMemories).at(0)
    const latest = pending ?? saved.at(0)

    return {
      upcomingReminders: valueOf(reminders)
        .filter((reminder) => reminder.status === 'active')
        .sort(
          (a, b) =>
            (a.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER) -
            (b.nextFireAt?.toMillis() ?? Number.MAX_SAFE_INTEGER)
        )
        .slice(0, REMINDERS_SHOWN)
        .map(({ id, body, nextFireAt, recurrence }) => ({
          id,
          body,
          nextFireAt: nextFireAt?.toISO() ?? null,
          recurrence,
        })),
      recentActivity: valueOf(activity)
        .slice(0, ACTIVITY_SHOWN)
        .map(({ id, action, occurredAt }) => ({ id, action, occurredAt })),
      pendingApprovalsCount: waitingApprovals.status === 'fulfilled' ? waitingApprovals.value : 0,
      memorySummary: {
        counts,
        known: saved.slice(0, KNOWN_SHOWN).map(({ content }) => content),
        latest: latest
          ? {
              id: latest.id,
              content: latest.content,
              type: latest.type,
              pending: pending !== undefined,
              createdAt: latest.createdAt,
            }
          : null,
      },
      assistantDocuments: valueOf(documents).map(({ kind, content, author, updatedAt }) => ({
        kind,
        excerpt: excerptOf(content),
        author,
        updatedAt: updatedAt?.toISO() ?? null,
      })),
      welcome:
        welcome.status === 'fulfilled' ? welcome.value : { isWaiting: false, canMeet: false },
    }
  }
}
