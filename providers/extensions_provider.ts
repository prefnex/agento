import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ApplicationService } from '@adonisjs/core/types'
import UsageGate from '#contracts/extensions/usage_gate'
import UsageRecorder from '#contracts/extensions/usage_recorder'
import UsageLifecycle from '#contracts/extensions/usage_lifecycle'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import InstanceAdministration from '#contracts/extensions/instance_administration'
import WebExtensions from '#contracts/extensions/web_extensions'
import RegistrationGate from '#contracts/extensions/registration_gate'
import RegistrationLifecycle from '#contracts/extensions/registration_lifecycle'
import AllowAllUsageGate from '#integrations/extensions/defaults/allow_all_usage_gate'
import GatewayUsageRecorder from '#integrations/extensions/defaults/gateway_usage_recorder'
import DelegatingUsageLifecycle from '#integrations/extensions/defaults/delegating_usage_lifecycle'
import EmptyAdminExtensions from '#integrations/extensions/defaults/empty_admin_extensions'
import StandaloneInstanceAdministration from '#integrations/extensions/defaults/standalone_instance_administration'
import InstanceAccountsService from '#services/account/instance_accounts_service'
import StorageBackendsService from '#services/vault/storage_backends_service'
import SystemHealthService from '#services/system/system_health_service'
import EmptyWebExtensions from '#integrations/extensions/defaults/empty_web_extensions'
import InstanceSettingRegistrationGate from '#integrations/extensions/defaults/instance_setting_registration_gate'
import InstanceSettingRegistrationLifecycle from '#integrations/extensions/defaults/instance_setting_registration_lifecycle'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import ResourceLimits from '#contracts/extensions/resource_limits'
import InstanceSettingResourceLimits from '#integrations/extensions/defaults/instance_setting_resource_limits'
import ResourcePolicy from '#contracts/extensions/resource_policy'
import InstanceSettingResourcePolicy from '#integrations/extensions/defaults/instance_setting_resource_policy'
import ProviderPolicy from '#contracts/extensions/provider_policy'
import InstanceProviderPolicy from '#integrations/extensions/defaults/instance_provider_policy'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import RuntimeState from '#contracts/extensions/runtime_state'
import LocalRuntimeState from '#integrations/extensions/defaults/local_runtime_state'
import {
  isPortableSessionDriver,
  parseProcessRole,
  processRuntime,
} from '#services/system/process_runtime_service'
import env from '#start/env'
import extensionsConfig from '#config/extensions'
import i18nManager from '@adonisjs/i18n/services/main'

export interface ExtensionProviderInstance {
  migrationsPaths?: readonly string[]
  register?(): void | Promise<void>
  boot?(): void | Promise<void>
  start?(): void | Promise<void>
  ready?(): void | Promise<void>
  shutdown?(): void | Promise<void>
}

export interface ExtensionProviderConstructor {
  new (app: ApplicationService): ExtensionProviderInstance
  migrationsPaths?: readonly string[]
}

export interface ExtensionModule {
  default?: ExtensionProviderConstructor
  migrationsPaths?: readonly string[]
}

/**
 * Binds the core's default extension-point implementations (ARC-21, K010-Q1)
 * and loads every configured extension package (EXT-20, EXT-22).
 *
 * Each extension package exports an AdonisJS provider class as its default
 * export. The extension's full lifecycle (`register`, `boot`, `start`,
 * `ready`, `shutdown`) is run, with `register` and `boot` running after the
 * core's defaults are bound, so its container bindings replace them. Any
 * migration paths declared by the extension are appended to Lucid's
 * `migrations.paths` (DB-05).
 *
 * Failing to import or initialize a configured extension stops the boot with
 * an error naming the package so a misconfigured deployment never runs with
 * silent fallback defaults.
 */
export default class ExtensionsProvider {
  private loaded: { specifier: string; instance: ExtensionProviderInstance }[] = []

  constructor(
    protected app: ApplicationService,
    private packages: readonly string[] = extensionsConfig.packages
  ) {}

  register(): void {
    this.app.container.singleton(UsageGate, () => new AllowAllUsageGate())
    this.app.container.singleton(UsageRecorder, () => new GatewayUsageRecorder())
    // Resolved lazily at first use, so a package that binds its own
    // gate/recorder after this provider delegates to those (EXT-15).
    this.app.container.singleton(UsageLifecycle, async (resolver) => {
      return new DelegatingUsageLifecycle(
        await resolver.make(UsageGate),
        await resolver.make(UsageRecorder)
      )
    })
    this.app.container.singleton(AdminExtensions, () => new EmptyAdminExtensions())
    this.app.container.singleton(InstanceAdministration, async (resolver) => {
      return new StandaloneInstanceAdministration(
        await resolver.make(InstanceAccountsService),
        await resolver.make(StorageBackendsService),
        await resolver.make(SystemHealthService)
      )
    })
    this.app.container.singleton(WebExtensions, () => new EmptyWebExtensions())
    this.app.container.singleton(RegistrationGate, async () => {
      const registrationSettings = await this.app.container.make(RegistrationSettingsService)
      return new InstanceSettingRegistrationGate(registrationSettings)
    })
    this.app.container.singleton(RegistrationLifecycle, async () => {
      const registrationSettings = await this.app.container.make(RegistrationSettingsService)
      return new InstanceSettingRegistrationLifecycle(registrationSettings)
    })
    this.app.container.singleton(ResourceLimits, async () => {
      const store = await this.app.container.make(InstanceSettingStoreService)
      return new InstanceSettingResourceLimits(store)
    })
    // Resolved lazily at first use, like the caps above, so an enabled
    // package can replace this binding during its own registration.
    this.app.container.singleton(ResourcePolicy, async () => {
      const store = await this.app.container.make(InstanceSettingStoreService)
      return new InstanceSettingResourcePolicy(store)
    })
    // EXT-16: standalone default keeps the instance owner's provider
    // choices, activation and response policy unchanged.
    this.app.container.singleton(ProviderPolicy, () => new InstanceProviderPolicy())
    // Local process readiness/role state (EXT-19): the default reports
    // this process's own runtime; a package may replace it wholesale.
    processRuntime.configure({
      role: parseProcessRole(env.get('PROCESS_ROLE')),
      sessionPortable: isPortableSessionDriver(env.get('SESSION_DRIVER')),
    })
    this.app.container.singleton(RuntimeState, () => new LocalRuntimeState())
  }

  async boot(): Promise<void> {
    for (const specifier of this.packages) {
      let mod: ExtensionModule
      try {
        mod = (await import(specifier)) as ExtensionModule
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to load extension "${specifier}": ${detail}`, { cause: error })
      }

      const ProviderClass = mod.default
      if (typeof ProviderClass !== 'function') {
        throw new Error(
          `Failed to load extension "${specifier}": default export must be a provider class`
        )
      }

      const instance = new ProviderClass(this.app)
      try {
        await instance.register?.()
        await instance.boot?.()
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to load extension "${specifier}": ${detail}`, { cause: error })
      }
      this.loaded.push({ specifier, instance })

      const paths = [
        ...(mod.migrationsPaths ?? []),
        ...(ProviderClass.migrationsPaths ?? []),
        ...(instance.migrationsPaths ?? []),
      ]
      if (paths.length > 0) {
        this.registerMigrationPaths(paths)
      }
    }

    if (this.packages.length > 0) {
      /**
       * Enabled packages may have bound a `WebExtensions` implementation
       * (EXT-17) whose translation sources only exist after their boot;
       * reload so both locales resolve them on a hard reload (EPG-02).
       */
      await i18nManager.reloadTranslations()
    }
  }

  async start(): Promise<void> {
    for (const { specifier, instance } of this.loaded) {
      try {
        await instance.start?.()
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to load extension "${specifier}": ${detail}`, { cause: error })
      }
    }
  }

  async ready(): Promise<void> {
    for (const { specifier, instance } of this.loaded) {
      try {
        await instance.ready?.()
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to load extension "${specifier}": ${detail}`, { cause: error })
      }
    }
  }

  async shutdown(): Promise<void> {
    for (const { instance } of [...this.loaded].reverse()) {
      await instance.shutdown?.()
    }
    this.loaded = []
  }

  private registerMigrationPaths(paths: readonly string[]): void {
    const dbConfig = this.app.config.get<{
      connection?: string
      connections?: Record<string, { migrations?: { paths?: string[] } }>
    }>('database')
    const defaultConnection = dbConfig?.connection
    if (!defaultConnection) return

    const connectionConfig = dbConfig.connections?.[defaultConnection]
    if (!connectionConfig) return

    connectionConfig.migrations ??= {}
    if (!connectionConfig.migrations.paths?.length) {
      const coreDefault =
        this.app.relativePath(this.app.migrationsPath()).replaceAll('\\', '/') ||
        'database/migrations'
      connectionConfig.migrations.paths = [coreDefault]
    }

    const appRootPath = fileURLToPath(this.app.appRoot)

    for (const rawPath of paths) {
      const normalized = this.normalizeMigrationPath(rawPath, appRootPath)
      if (!connectionConfig.migrations.paths.includes(normalized)) {
        connectionConfig.migrations.paths.push(normalized)
      }
    }
  }

  /**
   * Lucid's `MigrationSource` resolves each entry via `new URL(dir, app.appRoot)`
   * and stores `join(dir, file)` in `adonis_schema`. Convert `file://` URLs and
   * absolute OS paths into POSIX paths relative to `app.appRoot` so migration
   * resolution works identically on Windows and POSIX (EXT-22, DB-05).
   */
  private normalizeMigrationPath(rawPath: string, appRootPath: string): string {
    const fsPath = rawPath.startsWith('file://') ? fileURLToPath(rawPath) : rawPath
    if (isAbsolute(fsPath)) {
      return relative(appRootPath, fsPath).replaceAll('\\', '/')
    }
    return fsPath.replaceAll('\\', '/')
  }
}
