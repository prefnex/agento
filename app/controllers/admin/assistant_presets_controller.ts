import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { I18n } from '@adonisjs/i18n'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import MailSettingsService from '#services/settings/mail_settings_service'
import PersonalizationService from '#services/personalization/personalization_service'
import type { Actor } from '#services/actor'
import AdminAssistantPresetsTransformer from '#transformers/admin/assistant_presets_transformer'
import {
  assistantDefaultsValidator,
  presetFormValidator,
} from '#validators/personalization/assistant_validators'

function labelOf(value: unknown): { ar: string; en: string } {
  const label = (value ?? {}) as { ar?: unknown; en?: unknown }
  return {
    ar: typeof label.ar === 'string' ? label.ar : '',
    en: typeof label.en === 'string' ? label.en : '',
  }
}

@inject()
export default class AssistantPresetsController {
  constructor(
    private personalization: PersonalizationService,
    private mailSettings: MailSettingsService,
    private adminExtensions: AdminExtensions
  ) {}

  private actor(ctx: HttpContext): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' }
  }

  private async buildAdminProps(actor: Actor, i18n: I18n) {
    const presets = await this.personalization.listPresets()
    const defaults = await this.personalization.getDefaults()
    const mail = await this.mailSettings.readPublic()
    const pages = await this.adminExtensions.pages(actor)

    const data = new AdminAssistantPresetsTransformer({
      presets: presets.map((preset) => ({
        id: preset.id,
        kind: preset.kind === 'style' ? ('style' as const) : ('personality' as const),
        label: labelOf(preset.label),
        instructions: preset.instructions,
        enabled: preset.enabled,
        sortOrder: preset.sortOrder,
      })),
      defaults,
      mailConfigured: mail.configured,
      extensionPages: pages.map((page) => ({ ...page })),
    }).toObject()

    return {
      ...pageMessages(i18n, 'admin'),
      ...data,
    }
  }

  async show(ctx: HttpContext) {
    return ctx.inertia.render(
      'admin/assistant_presets',
      await this.buildAdminProps(this.actor(ctx), ctx.i18n)
    )
  }

  async store(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(presetFormValidator)
    await this.personalization.createPreset(this.actor(ctx), {
      kind: payload.kind,
      label: { ar: payload.labelAr, en: payload.labelEn },
      instructions: payload.instructions,
      enabled: payload.enabled,
      sortOrder: payload.sortOrder,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateDefaults(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(assistantDefaultsValidator)
    await this.personalization.updateDefaults(this.actor(ctx), {
      defaultName: payload.defaultName,
      defaultPersonalityPresetId: payload.defaultPersonalityPresetId ?? null,
      defaultStylePresetId: payload.defaultStylePresetId ?? null,
      defaultAvatarPreset: payload.defaultAvatarPreset ?? '',
      allowCustomDescription: payload.allowCustomDescription,
      maxCustomDescriptionLength: payload.maxCustomDescriptionLength,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(presetFormValidator)
    await this.personalization.updatePreset(this.actor(ctx), ctx.params.id as string, {
      kind: payload.kind,
      label: { ar: payload.labelAr, en: payload.labelEn },
      instructions: payload.instructions,
      enabled: payload.enabled,
      sortOrder: payload.sortOrder,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async destroy(ctx: HttpContext) {
    await this.personalization.deletePreset(this.actor(ctx), ctx.params.id as string)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }
}
