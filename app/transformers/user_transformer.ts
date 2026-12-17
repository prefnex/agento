import type User from '#models/user'
import { BaseTransformer } from '@adonisjs/core/transformers'

export default class UserTransformer extends BaseTransformer<User> {
  toObject() {
    const data = this.pick(this.resource, [
      'id',
      'fullName',
      'email',
      'role',
      'status',
      'locale',
      'timezone',
      'createdAt',
      'updatedAt',
      'initials',
    ])

    return {
      id: data.id,
      fullName: data.fullName,
      email: data.email,
      role: data.role,
      status: data.status,
      locale: data.locale,
      timezone: data.timezone,
      emailVerified: Boolean(this.resource.emailVerifiedAt),
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      initials: data.initials,
    }
  }
}
