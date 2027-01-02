import RegistrationLifecycle, {
  type RegistrationCompletionInput,
  type RegistrationFormAvailabilityInput,
} from '#contracts/extensions/registration_lifecycle'
import type RegistrationSettingsService from '#services/settings/registration_settings_service'

/**
 * Standalone default `RegistrationLifecycle` implementation (EXT-13, OSS-09):
 * the form follows the instance setting (closed by default, so a closed
 * instance stays closed even with a token) and completion is a no-op —
 * ordinary account creation is unchanged. Never logs the token.
 */
export default class InstanceSettingRegistrationLifecycle extends RegistrationLifecycle {
  constructor(private registrationSettings: RegistrationSettingsService) {
    super()
  }

  async isFormAvailable(_input: RegistrationFormAvailabilityInput): Promise<boolean> {
    return this.registrationSettings.isOpenSetting()
  }

  async complete(_input: RegistrationCompletionInput): Promise<void> {}
}
