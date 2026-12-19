import { BaseTransformer } from '@adonisjs/core/transformers'
import type { UserSecretKind } from '#models/user_secret'

/** Structural view of a secret row for the settings panel: metadata only. */
export interface UserSecretResource {
  id: string
  label: string
  kind: string
  allowedHost: string
  aiProviderId: string | null
  connectionId: string | null
  expiresAt: { toISO(): string | null } | null
  rotatedAt: { toISO(): string | null } | null
  createdAt: { toISO(): string | null }
}

export interface AiProviderOptionResource {
  id: string
  name: string
}

export type UserSecretData = {
  id: string
  label: string
  kind: UserSecretKind
  allowedHost: string
  aiProviderId: string | null
  connectionId: string | null
  expiresAt: string | null
  rotatedAt: string | null
  createdAt: string | null
}

export type AiProviderOptionData = {
  id: string
  name: string
}

export type UserSecretsData = {
  secrets: UserSecretData[]
  aiProviders: AiProviderOptionData[]
}

export interface UserSecretsResource {
  secrets: UserSecretResource[]
  aiProviders: AiProviderOptionResource[]
}

/**
 * Serializes the owner's secrets for the settings panel (SCR-05):
 * label/kind/host/timestamps only — the value, ciphertext and nonce
 * are never part of this shape, by construction.
 */
export default class UserSecretsTransformer extends BaseTransformer<UserSecretsResource> {
  toObject(): UserSecretsData {
    return {
      secrets: this.resource.secrets.map((secret) => ({
        id: secret.id,
        label: secret.label,
        kind: secret.kind as UserSecretKind,
        allowedHost: secret.allowedHost,
        aiProviderId: secret.aiProviderId,
        connectionId: secret.connectionId,
        expiresAt: secret.expiresAt?.toISO() ?? null,
        rotatedAt: secret.rotatedAt?.toISO() ?? null,
        createdAt: secret.createdAt.toISO(),
      })),
      aiProviders: this.resource.aiProviders.map((provider) => ({
        id: provider.id,
        name: provider.name,
      })),
    }
  }
}
