import { type DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Passkey from '#models/passkey'

export interface CreatePasskeyData {
  userId: string
  credentialId: Buffer
  publicKey: Buffer
  signCount: number
  transports: string[]
  name: string
}

export default class PasskeyRepository {
  listByUserId(userId: string, trx?: TransactionClientContract): Promise<Passkey[]> {
    return Passkey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .orderBy('created_at', 'desc')
      .exec()
  }

  /**
   * The guest sign-in lookup: resolve the account behind a credential ID.
   * This is the one cross-user read — it only identifies whose credential
   * was presented; every mutation afterwards is scoped by that user (IAM-12).
   */
  findByCredentialId(
    credentialId: Buffer,
    trx?: TransactionClientContract
  ): Promise<Passkey | null> {
    return Passkey.query({ client: trx }).where('credential_id', credentialId).first()
  }

  create(data: CreatePasskeyData, trx?: TransactionClientContract): Promise<Passkey> {
    return Passkey.create(
      {
        userId: data.userId,
        credentialId: data.credentialId,
        publicKey: data.publicKey,
        signCount: data.signCount,
        transports: data.transports,
        name: data.name,
        lastUsedAt: null,
      },
      { client: trx }
    )
  }

  /**
   * Refreshes only `last_used_at` (synced passkeys reporting a zero
   * counter): the stored counter is preserved, never moved backward.
   */
  async touchLastUsed(
    passkeyId: string,
    lastUsedAt: DateTime,
    trx?: TransactionClientContract
  ): Promise<void> {
    const rows = await Passkey.query({ client: trx }).where('id', passkeyId).update({ lastUsedAt })
    void rows
  }

  /**
   * Atomically advances the signature counter (DAC-31): a single
   * conditional UPDATE only matches while the stored counter is still
   * below the new one, so two concurrent assertions cannot both pass
   * the clone check. Returns false when the row was already advanced.
   */
  async advanceCounterIfGreater(
    passkeyId: string,
    newCounter: number,
    lastUsedAt: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await Passkey.query({ client: trx })
      .where('id', passkeyId)
      .where('sign_count', '<', newCounter)
      .update({ signCount: newCounter, lastUsedAt })
    return Number(rows[0] ?? 0) === 1
  }

  async deleteForUser(
    userId: string,
    passkeyId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await Passkey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', passkeyId)
      .delete()
    return Number(rows[0] ?? 0) === 1
  }
}
