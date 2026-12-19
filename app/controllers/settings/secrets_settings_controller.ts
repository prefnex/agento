import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import { DateTime } from 'luxon'
import AccountPolicy from '#policies/account_policy'
import UserSecretService from '#services/secrets/user_secret_service'
import { pageMessages } from '#services/i18n/page_messages'
import InvalidSecretException from '#exceptions/secrets/invalid_secret_exception'
import SecretNotFoundException from '#exceptions/secrets/secret_not_found_exception'
import {
  createUserSecretValidator,
  rotateUserSecretValidator,
} from '#validators/secrets/secret_validators'

/**
 * Settings → Secrets (K041, SEC-03): the secure page where the owner
 * enters, rotates and deletes their credentials. The value is
 * write-only — it arrives in the POST body, is encrypted by the
 * service, and is never rendered back (SCR-02/05). Section data rides
 * the shared `settingsData` prop (K033); this controller wires the
 * deep link and the writes, mirroring ApprovalsSettingsController.
 *
 * Rotate semantics: an empty/blank replacement value means "keep
 * unchanged" — the edit form is rotate-only-when-filled, so a blank
 * submit is a successful no-op rather than storing an empty secret.
 */
@inject()
export default class SecretsSettingsController {
  constructor(private secrets: UserSecretService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'secrets',
    })
  }

  async store({ auth, bouncer, i18n, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(createUserSecretValidator)

    let expiresAt: Date | null = null
    if (payload.expiresAt) {
      const parsed = DateTime.fromISO(payload.expiresAt)
      if (!parsed.isValid) {
        session.flash('error', i18nManager.locale(i18n.locale).t('settings.secrets.errors.invalid'))
        return response.redirect().back()
      }
      expiresAt = parsed.toJSDate()
    }

    try {
      await this.secrets.create(
        { userId: user.id, via: 'dashboard' },
        {
          label: payload.label,
          kind: payload.kind,
          allowedHost: payload.allowedHost,
          value: payload.value,
          aiProviderId: payload.aiProviderId ?? null,
          connectionId: payload.connectionId ?? null,
          expiresAt,
        }
      )
    } catch (error) {
      if (error instanceof InvalidSecretException) {
        session.flash('error', i18nManager.locale(i18n.locale).t('settings.secrets.errors.invalid'))
        return response.redirect().back()
      }
      throw error
    }

    session.flash('success', i18nManager.locale(i18n.locale).t('settings.secrets.created'))
    return response.redirect().back()
  }

  async rotate({ auth, bouncer, i18n, params, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const rawValue: unknown = request.input('value')
    if (typeof rawValue !== 'string' || rawValue.trim() === '') {
      session.flash('success', i18nManager.locale(i18n.locale).t('settings.secrets.rotated'))
      return response.redirect().back()
    }

    const payload = await request.validateUsing(rotateUserSecretValidator)
    try {
      await this.secrets.rotateValue(
        { userId: user.id, via: 'dashboard' },
        params.id,
        payload.value
      )
    } catch (error) {
      if (error instanceof SecretNotFoundException) {
        session.flash(
          'error',
          i18nManager.locale(i18n.locale).t('settings.secrets.errors.notFound')
        )
        return response.redirect().back()
      }
      if (error instanceof InvalidSecretException) {
        session.flash('error', i18nManager.locale(i18n.locale).t('settings.secrets.errors.invalid'))
        return response.redirect().back()
      }
      throw error
    }

    session.flash('success', i18nManager.locale(i18n.locale).t('settings.secrets.rotated'))
    return response.redirect().back()
  }

  async destroy({ auth, bouncer, i18n, params, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    try {
      await this.secrets.delete({ userId: user.id, via: 'dashboard' }, params.id)
    } catch (error) {
      if (error instanceof SecretNotFoundException) {
        session.flash(
          'error',
          i18nManager.locale(i18n.locale).t('settings.secrets.errors.notFound')
        )
        return response.redirect().back()
      }
      throw error
    }

    session.flash('success', i18nManager.locale(i18n.locale).t('settings.secrets.deleted'))
    return response.redirect().back()
  }
}
