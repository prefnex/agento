import type { ApplicationService } from '@adonisjs/core/types'

export const lifecycleCalls: string[] = []

export default class LifecycleExtensionProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    lifecycleCalls.push('register')
  }

  boot(): void {
    lifecycleCalls.push('boot')
  }

  start(): void {
    lifecycleCalls.push('start')
  }

  ready(): void {
    lifecycleCalls.push('ready')
  }
}
