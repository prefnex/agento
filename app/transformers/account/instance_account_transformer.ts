import { BaseTransformer } from '@adonisjs/core/transformers'
import type { InstanceAccountResource } from '#services/account/instance_accounts_service'

/**
 * One admin account row (K183): identity basics only — no password
 * hash, tokens or device data ever leave the server (WEB-20).
 */
export default class InstanceAccountTransformer extends BaseTransformer<InstanceAccountResource> {
  toObject(): InstanceAccountResource {
    return this.pick(this.resource, ['id', 'fullName', 'email', 'role', 'status', 'createdAt'])
  }
}
