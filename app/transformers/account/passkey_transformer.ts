import { BaseTransformer } from '@adonisjs/core/transformers'
import type Passkey from '#models/passkey'

export interface PasskeyData {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
}

/**
 * Serializes one Passkey for the security-settings list (WEB-20). Only
 * the label and timestamps leave the server — never the credential ID
 * bytes or the public key (WEB-52).
 */
export default class PasskeyTransformer extends BaseTransformer<Passkey> {
  toObject(): PasskeyData {
    return {
      id: this.resource.id,
      name: this.resource.name,
      createdAt: this.resource.createdAt.toISO() ?? '',
      lastUsedAt: this.resource.lastUsedAt?.toISO() ?? null,
    }
  }
}
