import { BaseTransformer } from '@adonisjs/core/transformers'
import type { UserAppearanceState } from '#services/appearance/theme_service'

export interface UserAppearanceResource {
  state: UserAppearanceState
}

export type UserAppearanceData = {
  appearance: {
    mode: string
    accent: string | null
    preset: string | null
    reduceTransparency: boolean
    reduceMotion: boolean
    quietStart: string | null
    quietEnd: string | null
    hasPreference: boolean
  }
  allow: {
    userChoice: boolean
    accents: string[]
    presets: string[]
  }
  defaults: {
    accent: string
    preset: string
    mode: string
    customAccent: { light: string; dark: string } | null
  }
}

/**
 * Serializes the signed-in Appearance screen props (WEB-20): the stored
 * preference (null accent/preset = admin default), the live allow
 * lists, and the admin defaults the fallback resolves to.
 */
export default class UserAppearanceTransformer extends BaseTransformer<UserAppearanceResource> {
  toObject(): UserAppearanceData {
    const { preference, instance } = this.resource.state
    return {
      appearance: {
        mode: preference?.themeMode ?? instance.default.mode,
        accent: preference?.themeAccent ?? null,
        preset: preference?.themePreset ?? null,
        reduceTransparency: preference?.reduceTransparency ?? false,
        reduceMotion: preference?.reduceMotion ?? false,
        quietStart: preference?.quietStart ? preference.quietStart.slice(0, 5) : null,
        quietEnd: preference?.quietEnd ? preference.quietEnd.slice(0, 5) : null,
        hasPreference: preference !== null,
      },
      allow: {
        userChoice: instance.allow.userChoice,
        accents: [...instance.allow.accents],
        presets: [...instance.allow.presets],
      },
      defaults: {
        accent: instance.default.accent,
        preset: instance.default.preset,
        mode: instance.default.mode,
        customAccent: instance.customAccent ? { ...instance.customAccent } : null,
      },
    }
  }
}
