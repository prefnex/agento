import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { I18n } from '@adonisjs/i18n'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import MailSettingsService from '#services/settings/mail_settings_service'
import FunctionModelService from '#services/ai/function_model_service'
import ModelCatalogService from '#services/ai/model_catalog_service'
import VoiceSettingsService from '#services/settings/voice_settings_service'
import type { Actor } from '#services/actor'
import AdminAiProvidersTransformer from '#transformers/admin/ai_providers_transformer'
import {
  addAiModelValidator,
  chooseFunctionModelValidator,
  chooseVoiceWorkerValidator,
  createAiProviderValidator,
  updateAiProviderValidator,
  updateAiModelValidator,
} from '#validators/ai/ai_provider_validators'
import AiModelNotFoundException from '#exceptions/ai/ai_model_not_found_exception'

@inject()
export default class AiProvidersController {
  constructor(
    private catalog: ModelCatalogService,
    private functionModels: FunctionModelService,
    private voiceSettings: VoiceSettingsService,
    private mailSettings: MailSettingsService,
    private adminExtensions: AdminExtensions
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' }
  }

  private async buildAdminProps(actor: Actor, i18n: I18n) {
    const catalog = await this.catalog.listCatalog()
    const functions = await this.functionModels.list(catalog)
    const voiceWorker = await this.voiceSettings.getWorker()
    const mail = await this.mailSettings.readPublic()
    const pages = await this.adminExtensions.pages(actor)

    const data = new AdminAiProvidersTransformer(
      AdminAiProvidersTransformer.fromCatalog(
        catalog,
        functions,
        voiceWorker,
        mail.configured,
        pages
      )
    ).toObject()

    return {
      ...pageMessages(i18n, 'admin'),
      ...data,
    }
  }

  async show(ctx: HttpContext) {
    return ctx.inertia.render(
      'admin/ai_providers',
      await this.buildAdminProps(this.actor(ctx), ctx.i18n)
    )
  }

  async store(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(createAiProviderValidator)
    const provider = await this.catalog.createProvider(this.actor(ctx), {
      name: payload.name,
      sdkProvider: payload.sdkProvider,
      preset: payload.preset,
      baseUrl: payload.baseUrl,
      apiKey: payload.apiKey,
      enabled: payload.enabled ?? true,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().toPath(`/admin/ai-providers?provider=${provider.id}`)
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(updateAiProviderValidator)
    await this.catalog.updateProvider(this.actor(ctx), ctx.params.id as string, {
      name: payload.name,
      sdkProvider: payload.sdkProvider,
      preset: payload.preset,
      baseUrl: payload.baseUrl,
      apiKey: payload.apiKey,
      enabled: payload.enabled,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async destroy(ctx: HttpContext) {
    await this.catalog.deleteProvider(this.actor(ctx), ctx.params.id as string)
    ctx.session.flash('success', ctx.i18n.t('admin.aiProviders.providerDeleted'))
    return ctx.response.redirect().toPath('/admin/ai-providers')
  }

  async chooseFunctionModel(ctx: HttpContext) {
    const { params, ...choice } = await ctx.request.validateUsing(chooseFunctionModelValidator)
    await this.functionModels.choose(this.actor(ctx), params.function, choice)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async chooseVoiceWorker(ctx: HttpContext) {
    const { worker } = await ctx.request.validateUsing(chooseVoiceWorkerValidator)
    await this.voiceSettings.chooseWorker(this.actor(ctx), worker)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async fetchModels(ctx: HttpContext) {
    const summary = await this.catalog.fetchProviderModels(this.actor(ctx), ctx.params.id as string)
    ctx.session.flash(
      'success',
      ctx.i18n.t('admin.aiProviders.fetched', {
        addedCount: summary.addedCount,
        missingCount: summary.missingCount,
        restoredCount: summary.restoredCount,
        totalCount: summary.totalCount,
      })
    )
    return ctx.response.redirect().back()
  }

  async addModel(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(addAiModelValidator)
    await this.catalog.addModel(this.actor(ctx), ctx.params.id as string, {
      modelKey: payload.modelKey,
      capabilities: [...payload.capabilities],
    })
    ctx.session.flash('success', ctx.i18n.t('admin.aiProviders.modelAdded'))
    return ctx.response.redirect().back()
  }

  async deleteModel(ctx: HttpContext) {
    await this.catalog.deleteModel(
      this.actor(ctx),
      ctx.params.id as string,
      ctx.params.modelId as string
    )
    ctx.session.flash('success', ctx.i18n.t('admin.aiProviders.modelDeleted'))
    return ctx.response.redirect().back()
  }

  async updateModel(ctx: HttpContext) {
    // R9a: HTML forms cannot submit a real null, so the dialog sends the
    // literal sentinel 'null' for emptied optional numerics — normalize it
    // (and a blank string) to null before validation, so clearing a field
    // in the dialog actually clears the column.
    const raw: Record<string, unknown> = { ...(ctx.request.all() as Record<string, unknown>) }
    for (const field of ['costCachePerMtok', 'costPerMinute'] as const) {
      if (raw[field] === '' || raw[field] === 'null') {
        raw[field] = null
      } else if (typeof raw[field] === 'string') {
        // Nullable number fields do not get Vine's string→number coercion
        // the plain number fields rely on, so convert here.
        const parsed = Number(raw[field])
        if (!Number.isNaN(parsed)) {
          raw[field] = parsed
        }
      }
    }
    // A single checked capability can arrive as a scalar from form
    // encoding; the validator expects the array shape.
    if (typeof raw.capabilities === 'string') {
      raw.capabilities = [raw.capabilities]
    }
    const payload = await updateAiModelValidator.validate(raw)

    // The nested route scopes the model to its provider: a model id from
    // another provider is a 404 here, not a silent cross-provider edit.
    const catalog = await this.catalog.listCatalog()
    const entry = catalog.find((item) => item.provider.id === (ctx.params.id as string))
    const owned = entry?.models.some((model) => model.id === (ctx.params.modelId as string))
    if (!owned) {
      throw new AiModelNotFoundException()
    }

    await this.catalog.updateModel(this.actor(ctx), ctx.params.modelId as string, {
      ...(payload.capabilities !== undefined ? { capabilities: [...payload.capabilities] } : {}),
      ...(payload.priceTier !== undefined ? { priceTier: payload.priceTier } : {}),
      ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
      ...(payload.costInputPerMtok !== undefined
        ? { costInputPerMtok: String(payload.costInputPerMtok) }
        : {}),
      ...(payload.costOutputPerMtok !== undefined
        ? { costOutputPerMtok: String(payload.costOutputPerMtok) }
        : {}),
      ...(payload.costCachePerMtok !== undefined
        ? {
            costCachePerMtok:
              payload.costCachePerMtok === null ? null : String(payload.costCachePerMtok),
          }
        : {}),
      ...(payload.costPerMinute !== undefined
        ? {
            costPerMinute: payload.costPerMinute === null ? null : String(payload.costPerMinute),
          }
        : {}),
      ...(payload.embeddingDims !== undefined ? { embeddingDims: payload.embeddingDims } : {}),
      ...(payload.enabled !== undefined ? { enabled: payload.enabled } : {}),
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }
}
