import { BaseTransformer } from '@adonisjs/core/transformers'

export type LinkedChannelIdentityData = {
  id: string
  channel: string
  displayName: string | null
  linkedAt: string
}

export type ChannelSettingsResource = {
  linkedIdentities: LinkedChannelIdentityData[]
  telegramIdentity: LinkedChannelIdentityData | null
  telegramBotUsername: string | null
  telegramLinkCode: { code: string; expiresAt: string } | null
}

export type ChannelSettingsData = {
  linkedIdentities: LinkedChannelIdentityData[]
  telegramIdentity: LinkedChannelIdentityData | null
  telegramBotUsername: string | null
  telegramLinkCode: { code: string; expiresAt: string } | null
}

/**
 * Serializes the user Channels settings section (K060, moved from the
 * account section K035): the owner's linked channel identities, the
 * Telegram summary the link/unlink flow drives, and the link code —
 * which rides here only on the render right after generation (the
 * flash pattern K018 recovery codes use); only its hash is stored.
 */
export default class ChannelSettingsTransformer extends BaseTransformer<ChannelSettingsResource> {
  toObject(): ChannelSettingsData {
    return {
      linkedIdentities: this.resource.linkedIdentities.map((identity) => ({ ...identity })),
      telegramIdentity: this.resource.telegramIdentity
        ? { ...this.resource.telegramIdentity }
        : null,
      telegramBotUsername: this.resource.telegramBotUsername,
      telegramLinkCode: this.resource.telegramLinkCode
        ? { ...this.resource.telegramLinkCode }
        : null,
    }
  }
}
