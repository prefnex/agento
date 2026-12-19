import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { I18n } from '@adonisjs/i18n'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import type { Actor } from '#services/actor'
import { pageMessages } from '#services/i18n/page_messages'
import MailService from '#services/mail/mail_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import RetentionOptionsSettingsService from '#services/settings/retention_options_settings_service'
import TaskPlanningService from '#services/tasks/task_planning_service'
import AdminInstanceSettingsTransformer from '#transformers/settings/admin_instance_settings_transformer'
import {
  generalSettingsValidator,
  legalSettingsFormValidator,
  lifecycleSettingsValidator,
  mailSettingsFormValidator,
  registrationSettingsValidator,
  dataExportAvailabilityValidator,
  retentionOptionsFormValidator,
  securitySettingsValidator,
  taskCapsValidator,
  testMailValidator,
} from '#validators/settings/instance_settings_validators'

@inject()
export default class InstanceSettingsController {
  constructor(
    private generalSettings: GeneralSettingsService,
    private registrationSettings: RegistrationSettingsService,
    private legalSettings: LegalSettingsService,
    private mailSettings: MailSettingsService,
    private mailService: MailService,
    private adminExtensions: AdminExtensions,
    private securitySettings: SecuritySettingsService,
    private lifecycleSettings: LifecycleSettingsService,
    private retentionOptionsSettings: RetentionOptionsSettingsService,
    private taskPlanning: TaskPlanningService
  ) {}

  private actor(ctx: HttpContext, via: Actor['via']): Actor {
    return { userId: ctx.auth.getUserOrFail().id, via }
  }

  private async buildAdminProps(actor: Actor, i18n: I18n) {
    const general = await this.generalSettings.getSettings()
    const open = await this.registrationSettings.isOpenSetting()
    const legal = await this.legalSettings.getSettings()
    const mail = await this.mailSettings.readPublic()
    const security = await this.securitySettings.getSettings()
    const lifecycle = await this.lifecycleSettings.getSettings()
    const retentionOptions = await this.retentionOptionsSettings.getSettings()
    const dataExportEnabled = await this.retentionOptionsSettings.getDataExportEnabled()
    const taskCaps = await this.taskPlanning.getCaps()
    const pages = await this.adminExtensions.pages(actor)
    const extensionPages = pages.map((page) => ({ ...page }))

    const data = new AdminInstanceSettingsTransformer({
      general,
      registration: { open },
      legal,
      mail,
      mailConfigured: mail.configured,
      security,
      lifecycle,
      retentionOptions,
      dataExportEnabled,
      taskCaps,
      extensionPages,
    }).toObject()

    return {
      ...pageMessages(i18n, 'admin'),
      ...data,
    }
  }

  async show(ctx: HttpContext) {
    return ctx.inertia.render(
      'admin/instance',
      await this.buildAdminProps(this.actor(ctx, 'admin'), ctx.i18n)
    )
  }

  async updateGeneral(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(generalSettingsValidator)
    await this.generalSettings.save(this.actor(ctx, 'admin'), payload)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateRegistration(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(registrationSettingsValidator)
    await this.registrationSettings.setOpen(this.actor(ctx, 'admin'), payload.open)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateSecurity(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(securitySettingsValidator)
    await this.securitySettings.save(this.actor(ctx, 'admin'), payload)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateLifecycle(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(lifecycleSettingsValidator)
    await this.lifecycleSettings.save(this.actor(ctx, 'admin'), payload)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  /**
   * K047 retention-options editor (PRV-07): parses the comma list
   * (`forever` = keep forever) and delegates the strict validation
   * (duplicates, range, default-in-list) to the service.
   */
  async updateRetentionOptions(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(retentionOptionsFormValidator)
    const options = payload.optionsText
      .split(',')
      .map((token) => token.trim())
      .filter((token) => token.length > 0)
      .map((token) => (token.toLowerCase() === 'forever' ? null : Number(token)))
    await this.retentionOptionsSettings.save(this.actor(ctx, 'admin'), {
      options: options as Array<number | null>,
      defaultDays: payload.defaultDays ?? null,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateTaskCaps(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(taskCapsValidator)
    await this.taskPlanning.saveCaps(this.actor(ctx, 'admin'), {
      maxSteps: payload.taskMaxSteps,
      maxSeconds: payload.taskMaxSeconds,
      maxStepAttempts: payload.taskStepMaxAttempts,
      maxCostUsd: payload.taskMaxCostUsd ?? null,
      concurrencyDefault: payload.taskConcurrencyDefault ?? null,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  /** K047-R2: PRV-05 availability toggle (same editor surface). */
  async updateDataExport(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(dataExportAvailabilityValidator)
    await this.retentionOptionsSettings.setDataExportEnabled(
      this.actor(ctx, 'admin'),
      payload.enabled
    )
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateLegal(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(legalSettingsFormValidator)

    const changeSummary =
      payload.changeSummaryAr || payload.changeSummaryEn
        ? { ar: payload.changeSummaryAr ?? '', en: payload.changeSummaryEn ?? '' }
        : null

    await this.legalSettings.saveSettings(this.actor(ctx, 'admin'), {
      minimumAge: payload.minimumAge,
      requireTerms: payload.requireTerms,
      termsVersion: payload.termsVersion ?? null,
      termsUrl: payload.termsUrl ?? null,
      privacyUrl: payload.privacyUrl ?? null,
      changeSummary,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async updateMail(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(mailSettingsFormValidator)
    await this.mailSettings.save(this.actor(ctx, 'admin'), payload)
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async sendTestMail(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(testMailValidator)
    const result = await this.mailService.sendTest(payload.toAddress, ctx.i18n.locale)

    if (result.ok) {
      ctx.session.flash('success', ctx.i18n.t('admin.mail.test.sent'))
    } else {
      ctx.session.flash('error', result.error)
    }

    return ctx.response.redirect().back()
  }
}
