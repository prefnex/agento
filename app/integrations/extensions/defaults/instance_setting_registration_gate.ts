import RegistrationGate, {
  type RegistrationGateDecision,
  type RegistrationGateInput,
} from '#contracts/extensions/registration_gate'
import type RegistrationSettingsService from '#services/settings/registration_settings_service'

/**
 * Default `RegistrationGate` implementation (EXT-03, OSS-09): admits only
 * while the instance setting `registration` is open; closed by default.
 */
export default class InstanceSettingRegistrationGate extends RegistrationGate {
  constructor(private registrationSettings: RegistrationSettingsService) {
    super()
  }

  async evaluate(_input: RegistrationGateInput): Promise<RegistrationGateDecision> {
    const open = await this.registrationSettings.isOpenSetting()
    return open ? { status: 'admit' } : { status: 'reject', reasonCode: 'auth.registration.closed' }
  }
}
