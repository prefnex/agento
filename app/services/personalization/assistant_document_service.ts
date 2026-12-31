import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import { LiveUpdates } from '#contracts/live_updates'
import AssistantDocumentNotAllowedException from '#exceptions/personalization/assistant_document_not_allowed_exception'
import AssistantDocumentVersionNotFoundException from '#exceptions/personalization/assistant_document_version_not_found_exception'
import AssistantDocumentRepository from '#repositories/personalization/assistant_document_repository'
import AssistantProfileRepository from '#repositories/personalization/assistant_profile_repository'
import UserRecipientService from '#services/account/user_recipient_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import AssistantDocumentCache from '#services/personalization/assistant_document_cache'
import {
  ASSISTANT_DOCUMENT_KINDS,
  type AssistantDocumentKind,
  type AssistantDocumentTexts,
} from '#services/personalization/assistant_document_kinds'
import { assistantDocumentTexts } from '#services/personalization/assistant_document_texts'
import PersonalizationService, {
  KEPT_DOCUMENT_VERSIONS,
} from '#services/personalization/personalization_service'
import {
  MAX_ASSISTANT_DOCUMENT_LENGTH,
  saveAssistantDocumentValidator,
} from '#validators/personalization/assistant_validators'

/** Who wrote a text. `default` was made from the presets. */
export type AssistantDocumentAuthor = 'user' | 'assistant' | 'default'

export interface AssistantDocumentView {
  kind: AssistantDocumentKind
  content: string
  author: AssistantDocumentAuthor
  updatedAt: DateTime | null
}

export interface AssistantDocumentVersionView {
  id: string
  content: string
  author: AssistantDocumentAuthor
  createdAt: DateTime
}

/** The assistant's SOUL and STYLE, changed by the user and by the assistant (ACC-45, ACC-46). */
@inject()
export default class AssistantDocumentService {
  constructor(
    private documents: AssistantDocumentRepository,
    private profiles: AssistantProfileRepository,
    private personalization: PersonalizationService,
    private recipients: UserRecipientService,
    private cache: AssistantDocumentCache,
    private activity: ActivityService,
    private liveUpdates: LiveUpdates
  ) {}

  /** Only the documents the user has of their own: see {@link assistantDocumentTexts}. */
  storedTexts(userId: string): Promise<Partial<AssistantDocumentTexts>> {
    return this.cache.textsForUser(userId)
  }

  async list(userId: string): Promise<{
    documents: AssistantDocumentView[]
    canEdit: boolean
    maxLength: number
  }> {
    const [rows, texts, { allowCustomDescription }] = await Promise.all([
      this.documents.listForUser(userId),
      this.startingTexts(userId),
      this.personalization.getDefaults(),
    ])
    return {
      documents: ASSISTANT_DOCUMENT_KINDS.map((kind) => {
        const row = rows.find((document) => document.kind === kind)
        return {
          kind,
          content: row?.content ?? texts[kind],
          author: (row?.author ?? 'default') as AssistantDocumentAuthor,
          updatedAt: row?.updatedAt ?? null,
        }
      }),
      canEdit: allowCustomDescription,
      maxLength: MAX_ASSISTANT_DOCUMENT_LENGTH,
    }
  }

  /** The older texts, newest first. */
  async listVersions(
    userId: string,
    kind: AssistantDocumentKind
  ): Promise<AssistantDocumentVersionView[]> {
    const rows = await this.documents.listVersionsForUser(userId, kind)
    return rows.map(({ id, content, author, createdAt }) => ({
      id,
      content,
      author: author as AssistantDocumentAuthor,
      createdAt,
    }))
  }

  async save(
    actor: Actor,
    kind: AssistantDocumentKind,
    input: { content: string },
    author: 'user' | 'assistant' = 'user'
  ): Promise<void> {
    const { content } = await saveAssistantDocumentValidator.validate(input)
    await this.change(actor, kind, 'assistant.document_updated', author, async () => content)
  }

  /** Brings an older text back. The one it replaces is kept too. */
  async restore(actor: Actor, kind: AssistantDocumentKind, versionId: string): Promise<void> {
    await this.change(actor, kind, 'assistant.document_restored', 'user', async (trx) => {
      const version = await this.documents.findVersionForUser(actor.userId, kind, versionId, trx)
      if (!version) {
        throw new AssistantDocumentVersionNotFoundException()
      }
      return version.content
    })
  }

  private async change(
    actor: Actor,
    kind: AssistantDocumentKind,
    action: 'assistant.document_updated' | 'assistant.document_restored',
    author: 'user' | 'assistant',
    textOf: (trx: TransactionClientContract) => Promise<string>
  ): Promise<void> {
    const { userId } = actor
    const { allowCustomDescription } = await this.personalization.getDefaults()
    if (!allowCustomDescription) {
      throw new AssistantDocumentNotAllowedException()
    }
    const starting = await this.startingTexts(userId)

    await db.transaction(async (trx) => {
      // One change of the user's assistant at a time: each keeps the text it replaces.
      await this.profiles.lockForUser(userId, trx)
      const rows = await this.documents.listForUser(userId, trx)
      const current = rows.find((document) => document.kind === kind)
      const content = await textOf(trx)
      if (content === (current?.content ?? starting[kind])) return

      const replaced = {
        kind,
        content: current?.content ?? starting[kind],
        author: current?.author ?? 'default',
      }
      await this.documents.addVersion(userId, replaced, KEPT_DOCUMENT_VERSIONS, trx)
      await this.documents.upsertForUser(userId, { kind, content, author }, trx)
      await this.activity.append(
        actor,
        {
          action,
          params: { document: kind, author, via: actor.via },
          decisionSource: author === 'assistant' ? 'automatic' : 'user',
          result: 'success',
        },
        trx
      )
      this.cache.forgetAfter(trx, userId)
      trx.after('commit', () => this.liveUpdates.assistantChanged(userId))
    })
  }

  private async startingTexts(userId: string): Promise<AssistantDocumentTexts> {
    const [profile, presets, recipient] = await Promise.all([
      this.personalization.getOrProvisionProfile(userId),
      this.personalization.listEnabledPresets(),
      this.recipients.findRecipientById(userId),
    ])
    return assistantDocumentTexts({}, profile, presets, recipient?.locale ?? 'en')
  }
}
