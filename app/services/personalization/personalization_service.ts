import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { LiveUpdates } from '#contracts/live_updates'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AssistantPresetRepository from '#repositories/personalization/assistant_preset_repository'
import AssistantProfileRepository from '#repositories/personalization/assistant_profile_repository'
import AssistantDocumentRepository from '#repositories/personalization/assistant_document_repository'
import type AssistantPreset from '#models/assistant_preset'
import type { AssistantPresetKind } from '#models/assistant_preset'
import type AssistantProfile from '#models/assistant_profile'
import ActivityService from '#services/activity/activity_service'
import AssistantDefaultsSettingsService, {
  type AssistantDefaults,
} from '#services/settings/assistant_defaults_settings_service'
import type { Actor } from '#services/actor'
import AssistantDocumentCache from '#services/personalization/assistant_document_cache'
import AssistantPresetNotFoundException from '#exceptions/personalization/assistant_preset_not_found_exception'
import InvalidAssistantPresetException from '#exceptions/personalization/invalid_assistant_preset_exception'
import CustomDescriptionNotAllowedException from '#exceptions/personalization/custom_description_not_allowed_exception'
import CustomDescriptionTooLongException from '#exceptions/personalization/custom_description_too_long_exception'
import {
  assistantDefaultsValidator,
  presetValidator,
  updateAssistantProfileValidator,
  updatePresetValidator,
} from '#validators/personalization/assistant_validators'

export type { AssistantDefaults }

/** Older texts kept of each document (ACC-46). */
export const KEPT_DOCUMENT_VERSIONS = 20

/** The provisioned profile row `getOrProvisionProfile` returns; named so cross-module consumers that must not import the AssistantProfile model (ARC-31) can type precomputed profiles. */
export type AssistantProfileRecord = AssistantProfile

/** One preset row as preset listings return it; named for the same cross-module consumers (ARC-31) — the run loop types resolved presets through this. */
export type AssistantPresetRecord = AssistantPreset

export interface SaveAssistantPresetInput {
  kind: AssistantPresetKind
  label: { ar: string; en: string }
  instructions: string
  enabled: boolean
  sortOrder?: number
}

export interface UpdateAssistantProfilePatch {
  assistantName?: string
  personalityPresetId?: string | null
  stylePresetId?: string | null
  customDescription?: string | null
  avatarPreset?: string
  /** Null: the default voice (ACC-49). */
  voice?: string | null
}

/**
 * Assistant personalization (ACC-20..27): one service API behind the
 * dashboard and the future chat tool (R23, ACC-25). The actor carries
 * `via`, so dashboard vs. channel updates stay distinguishable in the log.
 */
@inject()
export default class PersonalizationService {
  constructor(
    private presets: AssistantPresetRepository,
    private profiles: AssistantProfileRepository,
    private activityService: ActivityService,
    private assistantDefaults: AssistantDefaultsSettingsService,
    private liveUpdates: LiveUpdates,
    private documents: AssistantDocumentRepository,
    private documentCache: AssistantDocumentCache
  ) {}

  /**
   * Defaults with preset references resolved: an id that no longer points
   * at an enabled preset of the right kind (deleted, disabled, or a
   * starter preset removed by the admin) reads as `null`.
   */
  async getDefaults(trx?: TransactionClientContract): Promise<AssistantDefaults> {
    const defaults = await this.assistantDefaults.getSettings(trx)
    return {
      ...defaults,
      defaultPersonalityPresetId: await this.resolveDefaultPresetId(
        defaults.defaultPersonalityPresetId,
        'personality',
        trx
      ),
      defaultStylePresetId: await this.resolveDefaultPresetId(
        defaults.defaultStylePresetId,
        'style',
        trx
      ),
    }
  }

  private async resolveDefaultPresetId(
    presetId: string | null,
    kind: AssistantPresetKind,
    trx?: TransactionClientContract
  ): Promise<string | null> {
    if (!presetId) {
      return null
    }
    const preset = await this.presets.findById(presetId, trx)
    return preset && preset.kind === kind && preset.enabled ? preset.id : null
  }

  /** Whether an assistant profile row exists (K046 everything preview). */
  async hasProfile(userId: string): Promise<boolean> {
    return (await this.profiles.findByUserId(userId)) !== null
  }

  /** Tx-joining profile delete (K046 everything scope). */
  async deleteProfileInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    await this.documents.deleteAllForUser(userId, trx)
    this.documentCache.forgetAfter(trx, userId)
    return this.profiles.deleteForUser(userId, trx)
  }

  async getOrProvisionProfile(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<AssistantProfile> {
    const existing = await this.profiles.findByUserId(userId, trx)
    if (existing) {
      return existing
    }

    const defaults = await this.getDefaults(trx)
    return this.profiles.provisionForUser(
      userId,
      {
        assistantName: defaults.defaultName,
        personalityPresetId: defaults.defaultPersonalityPresetId,
        stylePresetId: defaults.defaultStylePresetId,
        customDescription: '',
        avatarPreset: defaults.defaultAvatarPreset,
        avatarFileId: null,
      },
      trx
    )
  }

  async updateProfile(actor: Actor, patch: UpdateAssistantProfilePatch): Promise<AssistantProfile> {
    const validated = await updateAssistantProfileValidator.validate(patch)

    const saved = await db.transaction(async (trx) => {
      await this.profiles.lockForUser(actor.userId, trx)
      const profile = await this.getOrProvisionProfile(actor.userId, trx)
      const next = {
        assistantName: profile.assistantName,
        personalityPresetId: profile.personalityPresetId,
        stylePresetId: profile.stylePresetId,
        customDescription: profile.customDescription,
        avatarPreset: profile.avatarPreset,
        avatarFileId: profile.avatarFileId,
        voice: validated.voice === undefined ? profile.voice : validated.voice,
      }

      if (validated.assistantName !== undefined) {
        next.assistantName = validated.assistantName
      }
      if (validated.avatarPreset !== undefined) {
        next.avatarPreset = validated.avatarPreset
      }
      if (validated.personalityPresetId !== undefined) {
        next.personalityPresetId = await this.requireUsablePreset(
          validated.personalityPresetId,
          'personality',
          trx
        )
      }
      if (validated.stylePresetId !== undefined) {
        next.stylePresetId = await this.requireUsablePreset(validated.stylePresetId, 'style', trx)
      }
      if (validated.customDescription !== undefined) {
        const description = validated.customDescription ?? ''
        if (description !== profile.customDescription) {
          const defaults = await this.getDefaults(trx)
          if (!defaults.allowCustomDescription) {
            throw new CustomDescriptionNotAllowedException()
          }
          if (description.length > defaults.maxCustomDescriptionLength) {
            throw new CustomDescriptionTooLongException(defaults.maxCustomDescriptionLength)
          }
        }
        next.customDescription = description
      }

      // Before the save, which changes `profile` too.
      if (next.personalityPresetId !== profile.personalityPresetId) {
        await this.startDocumentAgain(actor.userId, 'soul', trx)
      }
      if (
        next.stylePresetId !== profile.stylePresetId ||
        next.customDescription !== profile.customDescription
      ) {
        await this.startDocumentAgain(actor.userId, 'style', trx)
      }
      const updated = await this.profiles.upsertForUser(actor.userId, next, trx)

      await this.activityService.append(
        actor,
        {
          action: 'assistant.profile_updated',
          params: { assistantName: updated.assistantName, via: actor.via },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return updated
    })

    // K091 (RT-04): tell the owner's open pages the assistant identity
    // changed (name/avatar ride the always-props on reload). Fires
    // only after the transaction commits, and a broadcast failure
    // must never fail the save that already landed.
    try {
      this.liveUpdates.assistantChanged(actor.userId)
    } catch (error) {
      logger
        .use('app')
        .warn(
          { err: error, userId: actor.userId },
          'Assistant-changed live broadcast failed after profile save'
        )
    }
    return saved
  }

  /**
   * A newly chosen preset takes effect at once (ACC-25): the user's own text
   * gives way to the one made from it, and stays among the older versions.
   */
  private async startDocumentAgain(
    userId: string,
    kind: 'soul' | 'style',
    trx: TransactionClientContract
  ): Promise<void> {
    const rows = await this.documents.listForUser(userId, trx)
    const own = rows.find((document) => document.kind === kind)
    if (!own) return
    const { content, author } = own
    await this.documents.addVersion(userId, { kind, content, author }, KEPT_DOCUMENT_VERSIONS, trx)
    await this.documents.deleteForUser(userId, kind, trx)
    this.documentCache.forgetAfter(trx, userId)
  }

  private async requireUsablePreset(
    presetId: string | null,
    kind: AssistantPresetKind,
    trx?: TransactionClientContract
  ): Promise<string | null> {
    if (presetId === null) {
      return null
    }
    const preset = await this.presets.findById(presetId, trx)
    if (!preset || preset.kind !== kind || !preset.enabled) {
      throw new InvalidAssistantPresetException()
    }
    return preset.id
  }

  listPresets(trx?: TransactionClientContract): Promise<AssistantPreset[]> {
    return this.presets.listAll(trx)
  }

  listEnabledPresets(
    kind?: AssistantPresetKind,
    trx?: TransactionClientContract
  ): Promise<AssistantPreset[]> {
    return this.presets.listEnabled(kind, trx)
  }

  async createPreset(actor: Actor, input: SaveAssistantPresetInput): Promise<AssistantPreset> {
    const validated = await presetValidator.validate(input)

    return db.transaction(async (trx) => {
      const preset = await this.presets.create(
        {
          kind: validated.kind,
          label: validated.label,
          instructions: validated.instructions,
          enabled: validated.enabled,
          sortOrder: validated.sortOrder ?? 0,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.assistant_preset_saved',
          params: { kind: preset.kind, presetId: preset.id },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return preset
    })
  }

  async updatePreset(
    actor: Actor,
    presetId: string,
    input: Partial<SaveAssistantPresetInput>
  ): Promise<AssistantPreset> {
    const validated = await updatePresetValidator.validate(input)

    return db.transaction(async (trx) => {
      const existing = await this.presets.findById(presetId, trx)
      if (!existing) {
        throw new AssistantPresetNotFoundException()
      }

      // K024-R4: a preset's kind is immutable after creation — profiles
      // and defaults reference presets by kind-specific slots.
      if (validated.kind !== undefined && validated.kind !== existing.kind) {
        throw new InvalidAssistantPresetException('A preset kind cannot be changed after creation.')
      }

      const preset = await this.presets.update(
        presetId,
        {
          kind: validated.kind as AssistantPresetKind | undefined,
          label: validated.label,
          instructions: validated.instructions,
          enabled: validated.enabled,
          sortOrder: validated.sortOrder,
        },
        trx
      )
      if (!preset) {
        throw new AssistantPresetNotFoundException()
      }

      await this.activityService.append(
        actor,
        {
          action: 'settings.assistant_preset_saved',
          params: { kind: preset.kind, presetId: preset.id },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      return preset
    })
  }

  async deletePreset(actor: Actor, presetId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const preset = await this.presets.findById(presetId, trx)
      if (!preset) {
        throw new AssistantPresetNotFoundException()
      }

      await this.presets.delete(presetId, trx)

      const defaults = await this.assistantDefaults.getSettings(trx)
      if (
        defaults.defaultPersonalityPresetId === presetId ||
        defaults.defaultStylePresetId === presetId
      ) {
        await this.assistantDefaults.writeValue(
          {
            ...defaults,
            defaultPersonalityPresetId:
              defaults.defaultPersonalityPresetId === presetId
                ? null
                : defaults.defaultPersonalityPresetId,
            defaultStylePresetId:
              defaults.defaultStylePresetId === presetId ? null : defaults.defaultStylePresetId,
          },
          trx
        )
      }

      await this.activityService.append(
        actor,
        {
          action: 'settings.assistant_preset_deleted',
          params: { kind: preset.kind, presetId: preset.id },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })
  }

  async updateDefaults(actor: Actor, input: AssistantDefaults): Promise<AssistantDefaults> {
    const validated = await assistantDefaultsValidator.validate(input)
    const value: AssistantDefaults = {
      defaultName: validated.defaultName,
      defaultPersonalityPresetId: validated.defaultPersonalityPresetId ?? null,
      defaultStylePresetId: validated.defaultStylePresetId ?? null,
      defaultAvatarPreset: validated.defaultAvatarPreset ?? '',
      allowCustomDescription: validated.allowCustomDescription,
      maxCustomDescriptionLength: validated.maxCustomDescriptionLength,
    }

    if (value.defaultPersonalityPresetId !== null) {
      await this.requireUsablePreset(value.defaultPersonalityPresetId, 'personality')
    }
    if (value.defaultStylePresetId !== null) {
      await this.requireUsablePreset(value.defaultStylePresetId, 'style')
    }

    await this.assistantDefaults.save(actor, value)
    return this.getDefaults()
  }
}
