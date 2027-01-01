import { inject } from '@adonisjs/core'
import DeviceService from '#services/account/device_service'
import PasskeyService, { type PasskeyList } from '#services/account/passkey_service'
import PasswordResetService from '#services/account/password_reset_service'
import ReauthService from '#services/account/reauth_service'
import TwoFactorService from '#services/account/two_factor_service'
import ThemeService from '#services/appearance/theme_service'
import PersonalizationService, {
  type AssistantProfileRecord,
} from '#services/personalization/personalization_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import PasskeyTransformer from '#transformers/account/passkey_transformer'
import UserDeviceTransformer from '#transformers/account/user_device_transformer'
import UserAppearanceTransformer, {
  type UserAppearanceData,
} from '#transformers/appearance/user_appearance_transformer'
import AssistantProfileTransformer, {
  type AssistantPresetOptionResource,
  type AssistantProfileData,
} from '#transformers/personalization/assistant_profile_transformer'
import AccountSettingsTransformer, {
  type AccountSettingsData,
  type AccountSettingsResource,
} from '#transformers/settings/account_settings_transformer'
import ChannelSettingsTransformer, {
  type ChannelSettingsData,
} from '#transformers/channels/channel_settings_transformer'
import TelegramConfigService from '#services/channels/telegram_config_service'
import SystemHealthService from '#services/system/system_health_service'
import UpdateCheckService from '#services/system/update_check_service'
import AdminPolicy from '#policies/admin_policy'
import SystemSettingsTransformer, {
  type SystemSettingsData,
} from '#transformers/system/system_settings_transformer'
import SecuritySettingsTransformer, {
  type SecuritySettingsData,
} from '#transformers/settings/security_settings_transformer'
import ApprovalService from '#services/approvals/approval_service'
import StandingApprovalsTransformer, {
  type StandingApprovalsData,
} from '#transformers/approvals/standing_approvals_transformer'
import ModelCatalogService from '#services/ai/model_catalog_service'
import UserSecretService from '#services/secrets/user_secret_service'
import VaultKeyService from '#services/keys/vault_key_service'
import RetentionOptionsSettingsService from '#services/settings/retention_options_settings_service'
import DataExportService from '#services/privacy/data_export_service'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import PrivacySettingsTransformer, {
  type PrivacySettingsData,
} from '#transformers/privacy/privacy_settings_transformer'
import UserSecretsTransformer, {
  type UserSecretsData,
} from '#transformers/secrets/user_secrets_transformer'

/**
 * The slice of the authenticated user the settings panels read. Typed
 * structurally so this settings-owned service never imports the
 * account-owned User model (ARC-31); the middleware's already-resolved
 * shared user (expired-pause lazy resume applied) satisfies it.
 */
export interface SettingsDataUser {
  id: string
  role: string
  status: string
  pausedUntil: { toISO(): string | null } | null
}

/** Minimal session read surface for the flash/reauth-dependent bits. */
export interface SettingsSessionReader {
  get(key: string): unknown
  flashMessages?: { get(key: string): unknown }
}

/** All four settings sections' panel data, shared on every app page (K033). */
export type SettingsData = {
  account: AccountSettingsData
  security: SecuritySettingsData
  assistant: AssistantProfileData
  appearance: UserAppearanceData
  approvals: StandingApprovalsData
  secrets: UserSecretsData
  channels: ChannelSettingsData
  /** K059: live system checks — instance_admin only, `null` otherwise. */
  system: SystemSettingsData | null
  /** K047: auto-save pref, retention pick + options, export state. */
  privacy: PrivacySettingsData
}

/**
 * The supported timezone list never changes at runtime, so it is
 * computed once at module load instead of per request (K033-R2): this
 * runs on every authenticated page render via the shared props.
 */
const SUPPORTED_TIMEZONES: string[] = (() => {
  const values = new Set<string>(Intl.supportedValuesOf('timeZone'))
  values.add('UTC')
  return [...values]
})()

function labelOf(value: unknown): { ar: string; en: string } {
  const label = (value ?? {}) as { ar?: unknown; en?: unknown }
  return {
    ar: typeof label.ar === 'string' ? label.ar : '',
    en: typeof label.en === 'string' ? label.en : '',
  }
}

/**
 * Pure assembly for the Settings overlay panels (K033): the same
 * transformer-shaped data the four settings `show()` actions used to
 * pass as page props, extracted verbatim. The middleware shares it on
 * every authenticated page so the overlay opens and switches sections
 * in place with no Inertia visit; controllers keep authorization and
 * page messages, and write-ish lazy resolution (expired-pause resume)
 * stays in the middleware's shared-user resolution, not here.
 */
@inject()
export default class SettingsDataService {
  constructor(
    private passwordReset: PasswordResetService,
    private reauth: ReauthService,
    private passkeys: PasskeyService,
    private lifecycleSettings: LifecycleSettingsService,
    private twoFactor: TwoFactorService,
    private securitySettings: SecuritySettingsService,
    private devices: DeviceService,
    private personalization: PersonalizationService,
    private themeService: ThemeService,
    private channelLinks: ChannelLinkService,
    private approvals: ApprovalService,
    private secrets: UserSecretService,
    private modelCatalog: ModelCatalogService,
    private telegramConfig: TelegramConfigService,
    private systemHealth: SystemHealthService,
    private vaultKeys: VaultKeyService,
    private retentionOptionsSettings: RetentionOptionsSettingsService,
    private dataExport: DataExportService,
    private voice: RealtimeVoiceService
  ) {}

  async accountData(
    user: SettingsDataUser,
    session?: SettingsSessionReader,
    precomputedPasskeys?: PasskeyList
  ) {
    const passkeyRows = precomputedPasskeys ?? (await this.passkeys.listForUser(user.id))

    return new AccountSettingsTransformer({
      timezones: SUPPORTED_TIMEZONES,
      reauthFresh: this.reauth.isFresh(session?.get('reauthenticatedAt')),
      mailConfigured: await this.passwordReset.isAvailable(),
      hasPasskeys: passkeyRows.length > 0,
      // The Lucid column is typed `string`; the DB CHECK constrains it to UserStatus.
      status: user.status as AccountSettingsResource['status'],
      pausedUntil: user.pausedUntil?.toISO() ?? null,
      closureGraceDays: await this.lifecycleSettings.getClosureGraceDays(),
    }).toObject()
  }

  async securityData(
    user: SettingsDataUser,
    session?: SettingsSessionReader,
    precomputedPasskeys?: PasskeyList
  ) {
    const passkeyRows = precomputedPasskeys ?? (await this.passkeys.listForUser(user.id))
    const twoFactorStatus = await this.twoFactor.getStatus(user.id)
    const mandatory = await this.securitySettings.isMandatoryForRole(user.role)

    const setupFlash: unknown = session?.get('twoFactorSetup')
    let setup: { qrSvg: string; manualSecret: string } | null = null
    if (
      setupFlash !== null &&
      typeof setupFlash === 'object' &&
      'qrSvg' in setupFlash &&
      'manualSecret' in setupFlash &&
      typeof setupFlash.qrSvg === 'string' &&
      typeof setupFlash.manualSecret === 'string'
    ) {
      setup = { qrSvg: setupFlash.qrSvg, manualSecret: setupFlash.manualSecret }
    }

    const codesFlash: unknown = session?.get('twoFactorRecoveryCodes')
    let recoveryCodes: string[] | null = null
    if (Array.isArray(codesFlash)) {
      const valid = codesFlash.filter((code): code is string => typeof code === 'string')
      recoveryCodes = valid.length === codesFlash.length ? valid : null
    }

    const sessionDeviceId = session?.get('deviceId')
    const deviceRows = await this.devices.listActiveForUser(user.id)
    const vaultStatus = await this.vaultKeys.rotationStatus(user.id)

    return new SecuritySettingsTransformer({
      reauthFresh: this.reauth.isFresh(session?.get('reauthenticatedAt')),
      twoFactorEnabled: twoFactorStatus.enabled,
      remainingRecoveryCodes: twoFactorStatus.remainingRecoveryCodes,
      twoFactorMandatory: mandatory,
      twoFactorSetup: setup,
      twoFactorRecoveryCodes: recoveryCodes,
      passkeys: passkeyRows.map((passkey) => new PasskeyTransformer(passkey).toObject()),
      devices: deviceRows.map((device) =>
        new UserDeviceTransformer(
          device,
          typeof sessionDeviceId === 'string' ? sessionDeviceId : null
        ).toObject()
      ),
      vaultKey: {
        rotationState: vaultStatus.state,
        rotationDone: vaultStatus.done,
        rotationTotal: vaultStatus.total,
        hasVaultFiles: vaultStatus.hasVaultFiles,
      },
    }).toObject()
  }

  async assistantData(
    user: SettingsDataUser,
    locale?: string,
    precomputedProfile?: AssistantProfileRecord
  ) {
    const profile =
      precomputedProfile ?? (await this.personalization.getOrProvisionProfile(user.id))
    const defaults = await this.personalization.getDefaults()
    const [personalityPresets, stylePresets, voices] = await Promise.all([
      this.personalization.listEnabledPresets('personality'),
      this.personalization.listEnabledPresets('style'),
      this.voice.voices(),
    ])

    const toOption = (preset: { id: string; label: unknown }): AssistantPresetOptionResource => ({
      id: preset.id,
      label: labelOf(preset.label),
    })

    return new AssistantProfileTransformer({
      assistantName: profile.assistantName,
      personalityPresetId: profile.personalityPresetId,
      stylePresetId: profile.stylePresetId,
      customDescription: profile.customDescription,
      avatarPreset: profile.avatarPreset,
      voice: profile.voice,
      voices,
      personalityPresets: personalityPresets.map(toOption),
      stylePresets: stylePresets.map(toOption),
      allowCustomDescription: defaults.allowCustomDescription,
      maxCustomDescriptionLength: defaults.maxCustomDescriptionLength,
      locale: locale === 'ar' ? 'ar' : 'en',
    }).toObject()
  }

  async appearanceData(user: SettingsDataUser) {
    const state = await this.themeService.getUserAppearanceState(user.id)
    return new UserAppearanceTransformer({ state }).toObject()
  }

  /** K040: the owner's standing pre-approvals for the fifth shell section. */
  async approvalsData(user: SettingsDataUser) {
    const standingApprovals = await this.approvals.listStandingApprovals(user.id)
    return new StandingApprovalsTransformer({ standingApprovals }).toObject()
  }

  /**
   * K060: the owner's linked channels + Telegram link flow (moved out
   * of the account section, K035 service/endpoints unchanged), for the
   * seventh shell section. The bot username resolves through
   * `TelegramConfigService` (dashboard-cached value → env).
   */
  async channelsData(user: SettingsDataUser, session?: SettingsSessionReader) {
    // K035: the freshly generated link code rides one render through the
    // session flash; only its hash is stored server-side. Flashed values
    // live in `flashMessages` (the same store the Inertia middleware
    // reads `success`/`error` from), with `get()` as a fallback for
    // session doubles that only implement the values store.
    const linkFlash: unknown =
      session?.flashMessages?.get('telegramLinkCode') ?? session?.get('telegramLinkCode')
    let telegramLinkCode: { code: string; expiresAt: string } | null = null
    if (
      linkFlash !== null &&
      typeof linkFlash === 'object' &&
      'code' in linkFlash &&
      'expiresAt' in linkFlash &&
      typeof linkFlash.code === 'string' &&
      typeof linkFlash.expiresAt === 'string'
    ) {
      telegramLinkCode = { code: linkFlash.code, expiresAt: linkFlash.expiresAt }
    }

    const summaries = await this.channelLinks.listLinkedIdentitiesForUser(user.id)
    const linkedIdentities = summaries.map((identity) => ({
      id: identity.id,
      channel: identity.channel,
      displayName: identity.displayName,
      linkedAt: identity.linkedAt,
    }))
    const telegramIdentity =
      linkedIdentities.find((identity) => identity.channel === 'telegram') ?? null

    return new ChannelSettingsTransformer({
      linkedIdentities,
      telegramIdentity,
      telegramBotUsername: await this.telegramConfig.getBotUsername(),
      telegramLinkCode,
    }).toObject()
  }

  /**
   * K059: the instance admin's live prerequisite checks (SCL-02/04/09/10).
   * Super-admin only: every other role gets `null` so the shell never
   * lists the section and no check runs for them.
   */
  async systemData(user: SettingsDataUser) {
    // K059-R3: the exact AdminPolicy.manageInstance predicate (role +
    // active status), one place — same gate as the deep link and the
    // `systemProblems` prop.
    if (!new AdminPolicy().manageInstance(user)) {
      return null
    }
    const checks = await this.systemHealth.runChecks()
    const updateService = new UpdateCheckService()
    const [currentVersion, updateInfo] = await Promise.all([
      updateService.getCurrentVersion(),
      updateService.getCachedUpdate(),
    ])
    return new SystemSettingsTransformer({ checks, currentVersion, updateInfo }).toObject()
  }

  /**
   * K047: the Privacy & data section (screens §3.12) — the shared
   * PRV-02 auto-save switch, the user's stored PRV-07 retention
   * pick (null = forever/unset in the K046 storage semantics), the
   * instance-configured options + default, and the export state.
   */
  async privacyData(user: SettingsDataUser) {
    const [autoMemory, storedRetentionDays, retentionSettings, exportStatus, exportAvailable] =
      await Promise.all([
        this.themeService.isAutoMemoryEnabled(user.id),
        this.themeService.getRetentionDays(user.id),
        this.retentionOptionsSettings.getSettings(),
        this.dataExport.exportStatus({ userId: user.id, via: 'dashboard' }),
        this.retentionOptionsSettings.getDataExportEnabled(),
      ])
    // K047-R3: unset accounts are governed by the instance default.
    const retentionDays = storedRetentionDays ?? retentionSettings.defaultDays
    return new PrivacySettingsTransformer({
      autoMemory,
      retentionDays,
      retentionOptions: retentionSettings.options,
      retentionDefaultDays: retentionSettings.defaultDays,
      export: { ...exportStatus, available: exportAvailable },
    }).toObject()
  }

  /**
   * K041: the owner's secret metadata (never values — SCR-05) plus the
   * AI provider options for the BYOK binding select, for the sixth
   * shell section.
   */
  async secretsData(user: SettingsDataUser) {
    const [secrets, providers] = await Promise.all([
      this.secrets.listMetadata({ userId: user.id, via: 'dashboard' }),
      this.modelCatalog.listProviders(),
    ])
    return new UserSecretsTransformer({
      secrets,
      aiProviders: providers.map((provider) => ({ id: provider.id, name: provider.name })),
    }).toObject()
  }
}
