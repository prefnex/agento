import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import WelcomeDraftNotFoundException from '#exceptions/personalization/welcome_draft_not_found_exception'
import AssistantProfileRepository from '#repositories/personalization/assistant_profile_repository'
import type { Actor } from '#services/actor'
import {
  ASSISTANT_DOCUMENT_KINDS,
  type AssistantDocumentTexts,
} from '#services/personalization/assistant_document_kinds'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import PersonalizationService from '#services/personalization/personalization_service'
import {
  isWelcomeRunning,
  type Welcome,
  type WelcomeDraft,
} from '#services/personalization/welcome'
import { saveWelcomeDraftValidator } from '#validators/personalization/assistant_validators'

export interface WelcomeView {
  /** The user has not chosen how to begin yet. */
  isWaiting: boolean
  /** The admin lets users write the assistant's documents (ACC-24). */
  canMeet: boolean
}

/** Getting to know a new user, which writes the first SOUL and STYLE (ACC-47). */
@inject()
export default class WelcomeService {
  constructor(
    private profiles: AssistantProfileRepository,
    private personalization: PersonalizationService,
    private documents: AssistantDocumentService
  ) {}

  async view(userId: string): Promise<WelcomeView> {
    const [{ welcomedAt }, { allowCustomDescription }] = await Promise.all([
      this.personalization.getOrProvisionProfile(userId),
      this.personalization.getDefaults(),
    ])
    return { isWaiting: welcomedAt === null, canMeet: allowCustomDescription }
  }

  /** From here on, the replies in this conversation ask about the user. */
  async start(actor: Actor, conversationId: string): Promise<void> {
    await this.answer(actor.userId, {
      conversationId,
      startedAt: DateTime.now().toISO(),
      draft: null,
      isSaved: false,
    })
  }

  /** Also ends one that is running. What was saved before stays on its card. */
  async skip({ userId }: Actor): Promise<void> {
    const profile = await this.profiles.findByUserId(userId)
    const welcome = profile?.welcome as Welcome | null | undefined
    await this.answer(userId, welcome?.isSaved ? welcome : null)
  }

  /** Keeps what the assistant proposes until the user says yes. Null when they are not getting to know each other here. */
  async propose(
    userId: string,
    conversationId: string,
    texts: AssistantDocumentTexts
  ): Promise<string | null> {
    return db.transaction(async (trx) => {
      const welcome = await this.locked(userId, trx)
      if (!isWelcomeRunning(welcome, conversationId)) return null
      const draft = { id: randomUUID(), soul: texts.soul, style: texts.style }
      await this.profiles.updateWelcome(userId, { welcome: { ...welcome!, draft } }, trx)
      return draft.id
    })
  }

  /** A draft as its card shows it, or null when a newer one took its place. */
  async draft(
    userId: string,
    draftId: string
  ): Promise<(WelcomeDraft & { isSaved: boolean }) | null> {
    const profile = await this.profiles.findByUserId(userId)
    const welcome = profile?.welcome as Welcome | null | undefined
    return welcome?.draft?.id === draftId ? { ...welcome.draft, isSaved: welcome.isSaved } : null
  }

  /** The yes: both documents are written together, with what the user changed in them. */
  async save(actor: Actor, draftId: string, input: AssistantDocumentTexts): Promise<void> {
    const texts = await saveWelcomeDraftValidator.validate(input)
    const { userId } = actor
    await this.documents.saveTogether(actor, async (trx) => {
      const welcome = await this.locked(userId, trx)
      const draft = welcome?.draft
      if (!welcome || !draft || draft.id !== draftId || welcome.isSaved) {
        throw new WelcomeDraftNotFoundException()
      }
      const saved = { ...welcome, draft: { id: draft.id, ...texts }, isSaved: true }
      await this.profiles.updateWelcome(userId, { welcome: saved }, trx)
      return ASSISTANT_DOCUMENT_KINDS.map((kind) => ({
        kind,
        content: texts[kind],
        author: texts[kind] === draft[kind] ? ('assistant' as const) : ('user' as const),
      }))
    })
  }

  private async answer(userId: string, welcome: Welcome | null): Promise<void> {
    await this.personalization.getOrProvisionProfile(userId)
    await this.profiles.updateWelcome(userId, { welcome, welcomedAt: DateTime.now() })
  }

  private async locked(userId: string, trx: TransactionClientContract): Promise<Welcome | null> {
    const profile = await this.profiles.lockForUser(userId, trx)
    return (profile?.welcome ?? null) as Welcome | null
  }
}
