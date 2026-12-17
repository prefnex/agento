import type { ApplicationService } from '@adonisjs/core/types'

export default class ThrowingExtensionProvider {
  constructor(protected app: ApplicationService) {}

  ready(): void {
    throw new Error('fixture ready failure')
  }
}
