import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import ApprovalService from '#services/approvals/approval_service'
import { pageMessages } from '#services/i18n/page_messages'
import StandingApprovalValidationException, {
  type StandingApprovalValidationCode,
} from '#exceptions/approvals/standing_approval_validation_exception'
import ApprovalNotFoundException from '#exceptions/approvals/approval_not_found_exception'
import { createStandingApprovalValidator } from '#validators/approvals/approval_validators'

const ERROR_KEYS: Record<StandingApprovalValidationCode, string> = {
  payment_cap_required: 'settings.approvals.errors.paymentCapRequired',
  counterparty_required: 'settings.approvals.errors.counterpartyRequired',
  currency_required: 'settings.approvals.errors.currencyRequired',
  expiry_too_far: 'settings.approvals.errors.expiryTooFar',
  expiry_in_past: 'settings.approvals.errors.expiryInPast',
  not_preapprovable: 'settings.approvals.errors.notPreapprovable',
  password_sharing_refused: 'settings.approvals.errors.passwordSharingRefused',
  invalid_constraints: 'settings.approvals.errors.invalidConstraints',
  invalid_amount: 'settings.approvals.errors.invalidAmount',
}

/**
 * Settings → Approvals (K040, APR-23): the owner's standing
 * pre-approvals — list, create within the hard limits, cancel any
 * time. Section data rides the shared `settingsData` prop (K033);
 * this controller wires the deep link and the writes.
 */
@inject()
export default class ApprovalsSettingsController {
  constructor(private approvals: ApprovalService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'approvals',
    })
  }

  async store({ auth, bouncer, i18n, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(createStandingApprovalValidator)
    try {
      await this.approvals.createStandingApproval(
        { userId: user.id, via: 'dashboard' },
        {
          actionType: payload.actionType,
          counterparty: payload.counterparty ?? null,
          amountCapMinor: payload.amountCapMinor ?? null,
          currency: payload.currency ?? null,
          expiresInDays: payload.expiresInDays ?? null,
        }
      )
    } catch (error) {
      if (error instanceof StandingApprovalValidationException) {
        session.flash('error', i18nManager.locale(i18n.locale).t(ERROR_KEYS[error.reason]))
        return response.redirect().back()
      }
      throw error
    }

    session.flash('success', i18nManager.locale(i18n.locale).t('settings.approvals.created'))
    return response.redirect().back()
  }

  async destroy({ auth, bouncer, i18n, params, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    try {
      await this.approvals.cancelStandingApproval({ userId: user.id, via: 'dashboard' }, params.id)
    } catch (error) {
      if (error instanceof ApprovalNotFoundException) {
        session.flash(
          'error',
          i18nManager.locale(i18n.locale).t('settings.approvals.errors.notFound')
        )
        return response.redirect().back()
      }
      throw error
    }

    session.flash('success', i18nManager.locale(i18n.locale).t('settings.approvals.cancelled'))
    return response.redirect().back()
  }
}
