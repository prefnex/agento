import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UserPreferenceRepository, {
  type UpsertAppearancePreferencesData,
} from '#repositories/appearance/user_preference_repository'
import ThemeSettingsService, {
  type AdminThemeInput,
  type InstanceThemeSettings,
} from '#services/settings/theme_settings_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import ThemeChoiceNotAllowedException from '#exceptions/appearance/theme_choice_not_allowed_exception'
import { updateUserAppearanceValidator } from '#validators/appearance/theme_validators'
import {
  themeDefaults,
  type Mode,
  type PresetName,
  type Theme,
  type ThemeBrand,
} from '#theme/defaults'
import { normalizeThemeMode, resolveTheme, type ResolveThemeResult } from '#theme/resolve_theme'
import { avatarPalettes, parseAvatarPreset, type AvatarPaletteColor } from '#theme/avatar_parts'
import { readableAvatarAccent } from '#theme/contrast'

export interface ResolveThemeInput {
  userId?: string | null
  guestMode?: unknown
  /** Serialized `assistant_profiles.avatar_preset` of the signed-in user. */
  avatarPreset?: string | null
}

export interface UserAppearancePatch {
  themeMode?: Mode
  themeAccent?: string | null
  themePreset?: string | null
  reduceTransparency?: boolean
  reduceMotion?: boolean
  /** BG-03 quiet-hours window; null clears back to the default. */
  quietStart?: string | null
  quietEnd?: string | null
}

export interface UserAppearanceState {
  preference: {
    themeMode: Mode
    themeAccent: string | null
    themePreset: string | null
    reduceTransparency: boolean
    reduceMotion: boolean
    quietStart: string | null
    quietEnd: string | null
  } | null
  instance: InstanceThemeSettings
}

/**
 * Brand hexes for "From assistant avatar" (THM-11): the avatar palette's
 * strong stop adjusted per scheme to a WCAG-readable shade. When the
 * avatar's color part is `'accent'` there is no fixed hex to derive
 * from, so this returns null and the caller keeps the admin-default
 * accent (K026-Q1=A).
 */
export function resolveFromAvatarBrand(avatarPresetRaw: unknown): ThemeBrand | null {
  const color = parseAvatarPreset(avatarPresetRaw).color
  if (color === 'accent') {
    return null
  }
  return readableAvatarAccent(avatarPalettes[color as AvatarPaletteColor])
}

/**
 * The three-layer Theme Engine service (UI-12, UI-13): merges code
 * defaults -> admin `instance_settings.theme` -> signed-in user
 * `user_preferences` (or the guest `app_theme` cookie mode) into one
 * source theme and feeds it into `resolveTheme`, the single place that
 * produces `<html>` attributes and CSS variables.
 *
 * Reads are fresh from the database on every call (no cache):
 * revoking an accent or locking user choice must apply on the next
 * request, with a clean fallback to the admin default and no database
 * mutation of the stored preference (THM-04, UI-12).
 */
@inject()
export default class ThemeService {
  constructor(
    private themeSettings: ThemeSettingsService,
    private userPreferenceRepository: UserPreferenceRepository,
    private activityService: ActivityService
  ) {}

  async getInstanceTheme(trx?: TransactionClientContract): Promise<InstanceThemeSettings> {
    return this.themeSettings.getSettings(trx)
  }

  /** Whether a preferences row exists at all (K046 everything preview). */
  async hasUserPreferences(userId: string): Promise<boolean> {
    return (await this.userPreferenceRepository.findByUserId(userId)) !== null
  }

  /** Users with a finite retention pick (K046 purge job input). */
  async listRetentionSettings(): Promise<Array<{ userId: string; retentionDays: number }>> {
    return this.userPreferenceRepository.listWithRetention()
  }

  /**
   * Tx-joining preferences reset (K046 everything scope): the row is
   * deleted so instance defaults re-apply on next read. Returns
   * whether a row existed.
   */
  async resetPreferencesInTransaction(
    userId: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    return this.userPreferenceRepository.deleteForUser(userId, trx)
  }

  /** ENC-42 deep-file-search opt-in; the column default is off (K051). */
  async isDeepFileSearchEnabled(userId: string, trx?: TransactionClientContract): Promise<boolean> {
    const preference = await this.userPreferenceRepository.findByUserId(userId, trx)
    return preference?.deepFileSearch ?? false
  }

  /**
   * Tx-joining deep-search write (K051): the vault module owns the
   * flip transaction (preference + chunk cleanup/backfill enqueue),
   * this module owns the row — same split as the K046 reset seam.
   */
  async setDeepFileSearchInTransaction(
    userId: string,
    enabled: boolean,
    trx: TransactionClientContract
  ): Promise<void> {
    await this.userPreferenceRepository.upsertDeepFileSearch(userId, enabled, trx)
  }

  /** PRV-02 auto-save preference; the column default is on (true). */
  async isAutoMemoryEnabled(userId: string): Promise<boolean> {
    const preference = await this.userPreferenceRepository.findByUserId(userId)
    return preference?.autoMemory ?? true
  }

  /**
   * Flips the one auto-save preference both surfaces share (the memory
   * dashboard switch now, the settings privacy section with K047):
   * a single update path through the appearance-owned preferences row.
   */
  async setAutoMemory(actor: Actor, enabled: boolean): Promise<void> {
    await db.transaction(async (trx) => {
      await this.userPreferenceRepository.upsertAppearance(
        actor.userId,
        { autoMemory: enabled },
        trx
      )
      await this.activityService.append(
        actor,
        {
          action: 'user_preferences.auto_memory_updated',
          service: 'appearance',
          decisionSource: 'user',
          result: 'success',
          params: { autoMemory: enabled },
        },
        trx
      )
    })
  }

  /**
   * BG-03 quiet-hours window as stored ("HH:MM" local strings or
   * nulls): nulls mean the product default applies at read time in
   * the notification service, never a stored guess.
   */
  async getQuietHours(
    userId: string
  ): Promise<{ quietStart: string | null; quietEnd: string | null }> {
    const preference = await this.userPreferenceRepository.findByUserId(userId)
    // Postgres `time` columns read back as HH:MM:SS; normalize to
    // the HH:MM the inputs and the quiet-hours math use.
    return {
      quietStart: preference?.quietStart ? preference.quietStart.slice(0, 5) : null,
      quietEnd: preference?.quietEnd ? preference.quietEnd.slice(0, 5) : null,
    }
  }

  /** Persists the BG-03 window (validated "HH:MM" by the caller). */
  async setQuietHours(
    actor: Actor,
    quietStart: string | null,
    quietEnd: string | null
  ): Promise<void> {
    await db.transaction(async (trx) => {
      await this.userPreferenceRepository.upsertAppearance(
        actor.userId,
        { quietStart, quietEnd },
        trx
      )
      await this.activityService.append(
        actor,
        {
          action: 'user_preferences.quiet_hours_updated',
          service: 'appearance',
          decisionSource: 'user',
          result: 'success',
          params: { quietStart: quietStart ?? 'default', quietEnd: quietEnd ?? 'default' },
        },
        trx
      )
    })
  }

  /** PRV-07 retention pick (K047 settings): the stored
   * `message_retention_days`, or null when unset/forever. The
   * settings section layers the instance default on top for display.
   */
  async getRetentionDays(userId: string): Promise<number | null> {
    const preference = await this.userPreferenceRepository.findByUserId(userId)
    return preference?.messageRetentionDays ?? null
  }

  /**
   * Persists the PRV-07 pick (validated against the instance options
   * list by the caller): one update path through the preferences row,
   * with the content-free activity entry beside it.
   */
  async setRetentionDays(actor: Actor, retentionDays: number | null): Promise<void> {
    await db.transaction(async (trx) => {
      await this.userPreferenceRepository.upsertAppearance(
        actor.userId,
        { messageRetentionDays: retentionDays },
        trx
      )
      await this.activityService.append(
        actor,
        {
          action: 'user_preferences.message_retention_updated',
          service: 'appearance',
          decisionSource: 'user',
          result: 'success',
          params: { retentionDays: retentionDays ?? 'forever' },
        },
        trx
      )
    })
  }

  /** Plain preferences snapshot for the K047 data export (no secrets here). */
  async getPreferencesSnapshot(userId: string): Promise<Record<string, unknown>> {
    const preference = await this.userPreferenceRepository.findByUserId(userId)
    if (!preference) {
      return {}
    }
    return {
      autoMemory: preference.autoMemory,
      messageRetentionDays: preference.messageRetentionDays,
      defaultAskLevel: preference.defaultAskLevel,
      themeMode: preference.themeMode,
      themeAccent: preference.themeAccent,
      themePreset: preference.themePreset,
      reduceTransparency: preference.reduceTransparency,
      reduceMotion: preference.reduceMotion,
      voiceReplies: preference.voiceReplies,
      reminderSuggestions: preference.reminderSuggestions,
      quietStart: preference.quietStart,
      quietEnd: preference.quietEnd,
      webAccess: preference.webAccess,
      aiSignature: preference.aiSignature,
    }
  }

  /**
   * APR-25 ask level (K040 read path): `always` asks before every
   * tool run, `sensitive` (the default) only before sensitive ones.
   * Per-connection/site overrides land with R38/R41 and plug in here
   * without changing callers.
   */
  async getDefaultAskLevel(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<'sensitive' | 'always'> {
    const preference = await this.userPreferenceRepository.findByUserId(userId, trx)
    return preference?.defaultAskLevel === 'always' ? 'always' : 'sensitive'
  }

  /**
   * SCH-04 suggestion toggle (K056): the in-chat recurrence
   * suggestion surface exists only while this preference is on.
   * No preference row reads as the migration default (on).
   */
  async reminderSuggestionsEnabled(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const preference = await this.userPreferenceRepository.findByUserId(userId, trx)
    return preference?.reminderSuggestions !== false
  }

  async saveInstanceTheme(
    actor: Actor,
    input: AdminThemeInput,
    trx?: TransactionClientContract
  ): Promise<InstanceThemeSettings> {
    return this.themeSettings.save(actor, input, trx)
  }

  async getUserAppearanceState(userId: string): Promise<UserAppearanceState> {
    const [preference, instance] = await Promise.all([
      this.userPreferenceRepository.findByUserId(userId),
      this.themeSettings.getSettings(),
    ])
    return {
      preference: preference
        ? {
            themeMode: normalizeThemeMode(preference.themeMode),
            themeAccent: preference.themeAccent,
            themePreset: preference.themePreset as PresetName | null,
            reduceTransparency: preference.reduceTransparency,
            reduceMotion: preference.reduceMotion,
            quietStart: preference.quietStart,
            quietEnd: preference.quietEnd,
          }
        : null,
      instance,
    }
  }

  async resolve(input: ResolveThemeInput = {}): Promise<ResolveThemeResult> {
    const instance = await this.themeSettings.getSettings()

    const source: Theme = {
      ...themeDefaults,
      accent: instance.default.accent,
      preset: instance.default.preset,
      glass: instance.default.glass,
      mode: instance.default.mode,
      motion: 'on',
      custom: instance.custom,
      brand:
        instance.default.accent === 'custom' && instance.customAccent
          ? instance.customAccent
          : null,
    }

    if (input.userId) {
      const preference = await this.userPreferenceRepository.findByUserId(input.userId)
      if (preference) {
        source.mode = normalizeThemeMode(preference.themeMode, instance.default.mode)
        // Accessibility switches always apply, even when user choice is locked (THM-08, THM-10).
        if (preference.reduceTransparency) {
          source.glass = 'reduced'
        }
        if (preference.reduceMotion) {
          source.motion = 'reduced'
        }
        if (instance.allow.userChoice) {
          if (preference.themeAccent) {
            if (preference.themeAccent === 'from_avatar') {
              if (instance.allow.accents.includes('from_avatar')) {
                const brand = resolveFromAvatarBrand(input.avatarPreset)
                if (brand) {
                  source.brand = brand
                  source.accent = 'custom'
                }
                // 'accent' avatar part: keep the admin-default accent (K026-Q1=A).
              }
            } else if (instance.allow.accents.includes(preference.themeAccent)) {
              source.accent = preference.themeAccent as Theme['accent']
              source.brand = null
            }
            // Revoked accent: clean fallback to the admin default, row untouched.
          }
          if (
            preference.themePreset &&
            instance.allow.presets.includes(preference.themePreset as PresetName)
          ) {
            source.preset = preference.themePreset as PresetName
          }
        }
      }
    } else {
      // Guests: admin default plus the cookie mode only (THM-06, UI-61).
      source.mode = normalizeThemeMode(input.guestMode, instance.default.mode)
    }

    return resolveTheme(source.mode, source)
  }

  async saveUserAppearance(
    actor: Actor,
    patch: UserAppearancePatch,
    trx?: TransactionClientContract
  ): Promise<UserAppearanceState> {
    const validated = await updateUserAppearanceValidator.validate(patch)
    const instance = await this.themeSettings.getSettings(trx)

    if (validated.themeAccent) {
      if (!instance.allow.userChoice || !instance.allow.accents.includes(validated.themeAccent)) {
        throw new ThemeChoiceNotAllowedException()
      }
    }
    if (validated.themePreset) {
      if (!instance.allow.userChoice || !instance.allow.presets.includes(validated.themePreset)) {
        throw new ThemeChoiceNotAllowedException()
      }
    }

    const data: UpsertAppearancePreferencesData = {}
    if (validated.themeMode !== undefined) {
      data.themeMode = validated.themeMode
    }
    if (validated.themeAccent !== undefined) {
      data.themeAccent = validated.themeAccent
    }
    if (validated.themePreset !== undefined) {
      data.themePreset = validated.themePreset
    }
    if (validated.reduceTransparency !== undefined) {
      data.reduceTransparency = validated.reduceTransparency
    }
    if (validated.reduceMotion !== undefined) {
      data.reduceMotion = validated.reduceMotion
    }
    if (validated.quietStart !== undefined) {
      data.quietStart = validated.quietStart
    }
    if (validated.quietEnd !== undefined) {
      data.quietEnd = validated.quietEnd
    }

    const params: Record<string, string | number | boolean> = {}
    if (data.themeMode !== undefined) {
      params.themeMode = data.themeMode
    }
    if (data.themeAccent !== undefined) {
      params.themeAccent = data.themeAccent ?? ''
    }
    if (data.themePreset !== undefined) {
      params.themePreset = data.themePreset ?? ''
    }
    if (data.reduceTransparency !== undefined) {
      params.reduceTransparency = data.reduceTransparency
    }
    if (data.reduceMotion !== undefined) {
      params.reduceMotion = data.reduceMotion
    }
    if (data.quietStart !== undefined) {
      params.quietStart = data.quietStart ?? 'default'
    }
    if (data.quietEnd !== undefined) {
      params.quietEnd = data.quietEnd ?? 'default'
    }

    const write = async (client: TransactionClientContract) => {
      await this.userPreferenceRepository.upsertAppearance(actor.userId, data, client)
      await this.activityService.append(
        actor,
        {
          action: 'account.appearance_updated',
          params,
          decisionSource: 'user',
          result: 'success',
        },
        client
      )
    }

    if (trx) {
      await write(trx)
    } else {
      await db.transaction(write)
    }

    return this.getUserAppearanceState(actor.userId)
  }
}
