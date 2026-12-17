import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import TermsAcceptance from '#models/terms_acceptance'

export default class TermsAcceptanceRepository {
  async hasAcceptedVersion(
    userId: string,
    version: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const row = await TermsAcceptance.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .where('terms_version', version)
      .first()
    return Boolean(row)
  }

  async recordAcceptance(
    userId: string,
    version: string,
    trx?: TransactionClientContract
  ): Promise<TermsAcceptance> {
    return TermsAcceptance.create(
      {
        userId,
        termsVersion: version,
        acceptedAt: DateTime.now(),
      },
      { client: trx }
    )
  }

  async listForUser(userId: string, trx?: TransactionClientContract): Promise<TermsAcceptance[]> {
    return TermsAcceptance.query({ client: trx })
      .withScopes((scopes) => scopes.forUser(userId))
      .orderBy('accepted_at', 'asc')
  }
}
