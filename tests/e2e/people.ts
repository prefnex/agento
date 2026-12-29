import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import User from '#models/user'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import { apiSignIn } from '#tests/helpers/api'
import { AppClient } from './app_client.js'
import type { Stack } from './stack.js'

export const PASSWORD = 'secret-password'

/** New in every run: an account of a run that was cut off has another master key. */
const RUN = randomUUID().slice(0, 8)
export const address = (name: string) => `${name}-${RUN}@e2e.test`

/** An account that already exists, with the app signed in to it. */
export async function person(stack: Stack, name: string, extra: Partial<User> = {}) {
  const email = address(name)
  const user =
    (await User.findBy('email', email)) ??
    (await User.create({
      fullName: 'E2E User',
      email,
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
      locale: 'en',
      ...extra,
    }))
  const { token } = await apiSignIn(user)
  return new AppClient(stack.url).useToken({ token })
}

/** The first account of an instance is its admin; everyone after it is a user. */
export async function admin() {
  const user =
    (await User.findBy('email', 'e2e-admin@e2e.test')) ??
    (await User.create({
      fullName: 'E2E Admin',
      email: 'e2e-admin@e2e.test',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
      role: 'instance_admin',
    }))
  const actor = { userId: user.id, via: 'admin' as const }
  const registration = await app.container.make(RegistrationSettingsService)
  await registration.setOpen(actor, true)
  return actor
}

const wholeCount = Array.from({ length: 20 }, (_, index) => `n${index + 1}`).join(' ')

/** What `count slowly` must leave: one message from the user and one whole answer. */
export const ONE_EXCHANGE = [
  ['user', 'count slowly'],
  ['assistant', wholeCount],
]

export async function exchanged(client: AppClient, chat: string) {
  const messages = await client.messages(chat)
  return messages.map(({ role, content }) => [role, content])
}
