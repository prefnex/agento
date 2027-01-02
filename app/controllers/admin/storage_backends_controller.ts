import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import StorageBackendsService from '#services/vault/storage_backends_service'
import type { LocalBackendConfig, S3BackendConfig } from '#services/vault/storage_backend_resolver'
import StorageBackendTransformer from '#transformers/vault/storage_backend_transformer'
import {
  createStorageBackendValidator,
  updateStorageBackendValidator,
  vaultLimitsValidator,
} from '#validators/vault/vault_validators'
import InstanceAdministration from '#contracts/extensions/instance_administration'
import { setPrimaryStorageBackendValidator } from '#validators/account/instance_account_validators'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'

/**
 * Admin → Storage backends (K049, FS-08/FS-12): the managed-backend
 * registry. Connection configs are write-only — posted values are
 * encrypted by the service and never rendered back. Instance-admin
 * only via the `middleware.admin()` route gate.
 */
@inject()
export default class StorageBackendsController {
  constructor(
    private backends: StorageBackendsService,
    private adminExtensions: AdminExtensions,
    private administration: InstanceAdministration
  ) {}

  private actor(ctx: HttpContext) {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
  }

  async show(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const backends = await this.backends.list()
    const pages = await this.adminExtensions.pages(actor)
    return ctx.inertia.render('admin/storage_backends', {
      ...pageMessages(ctx.i18n, 'admin'),
      backends: backends.map((backend) => new StorageBackendTransformer(backend).toObject()),
      vaultLimits: await this.backends.getLimits(),
      extensionPages: pages.map((page) => ({ ...page })),
    })
  }

  async store(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(createStorageBackendValidator)
    const config = (this.buildConfig(payload, true) ?? {}) as LocalBackendConfig | S3BackendConfig
    await this.backends.create(this.actor(ctx), {
      name: payload.name,
      kind: payload.kind,
      ...(payload.status ? { status: payload.status } : {}),
      weight: payload.weight ?? 1,
      capacityBytes: payload.capacityBytes ?? null,
      config,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.storageBackends.saved'))
    return ctx.response.redirect().back()
  }

  /**
   * K183 (FS-11): choose the single primary managed backend. Other
   * backends and their files are preserved and stay readable; new
   * managed uploads land on the primary while it stays active.
   */
  async setPrimary(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(setPrimaryStorageBackendValidator)
    await this.administration.setPrimaryStorageBackend(this.actor(ctx), payload.backendId)
    ctx.session.flash('success', ctx.i18n.t('admin.storageBackends.primarySaved'))
    return ctx.response.redirect().back()
  }

  async updateLimits(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(vaultLimitsValidator)
    await this.backends.setVaultLimits(this.actor(ctx), {
      maxFileSizeBytes: payload.maxFileSizeBytes ?? null,
      managedQuotaBytes: payload.managedQuotaBytes ?? null,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.storageBackends.saved'))
    return ctx.response.redirect().back()
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(updateStorageBackendValidator)
    const config = this.buildConfig(payload, false)
    await this.backends.update(this.actor(ctx), ctx.params.id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(payload.weight !== undefined ? { weight: payload.weight } : {}),
      ...(payload.capacityBytes !== undefined ? { capacityBytes: payload.capacityBytes } : {}),
      ...(config ? { config } : {}),
    })
    ctx.session.flash('success', ctx.i18n.t('admin.storageBackends.saved'))
    return ctx.response.redirect().back()
  }

  private buildConfig(
    payload: {
      location?: string
      region?: string
      bucket?: string
      endpoint?: string
      accessKeyId?: string
      secretAccessKey?: string
      forcePathStyle?: boolean
      supportsACL?: boolean
      kind?: string
    },
    isCreate: boolean
  ): LocalBackendConfig | S3BackendConfig | Partial<S3BackendConfig> | undefined {
    const hasS3Fields =
      payload.region !== undefined ||
      payload.bucket !== undefined ||
      payload.accessKeyId !== undefined ||
      payload.secretAccessKey !== undefined ||
      payload.forcePathStyle !== undefined ||
      payload.supportsACL !== undefined
    if (isCreate && payload.kind === 's3') {
      if (!payload.region || !payload.bucket || !payload.accessKeyId || !payload.secretAccessKey) {
        throw new VaultInvalidOperationException(
          'An S3 backend needs region, bucket, and credentials.'
        )
      }
      return {
        region: payload.region,
        bucket: payload.bucket,
        accessKeyId: payload.accessKeyId,
        secretAccessKey: payload.secretAccessKey,
        ...(payload.endpoint ? { endpoint: payload.endpoint } : {}),
        ...(payload.forcePathStyle !== undefined ? { forcePathStyle: payload.forcePathStyle } : {}),
        ...(payload.supportsACL !== undefined ? { supportsACL: payload.supportsACL } : {}),
      }
    }
    if (payload.location !== undefined) {
      return { location: payload.location }
    }
    if (hasS3Fields) {
      return {
        ...(payload.region ? { region: payload.region } : {}),
        ...(payload.bucket ? { bucket: payload.bucket } : {}),
        ...(payload.endpoint ? { endpoint: payload.endpoint } : {}),
        ...(payload.accessKeyId ? { accessKeyId: payload.accessKeyId } : {}),
        ...(payload.secretAccessKey ? { secretAccessKey: payload.secretAccessKey } : {}),
        ...(payload.forcePathStyle !== undefined ? { forcePathStyle: payload.forcePathStyle } : {}),
        ...(payload.supportsACL !== undefined ? { supportsACL: payload.supportsACL } : {}),
      }
    }
    return isCreate ? {} : undefined
  }
}
