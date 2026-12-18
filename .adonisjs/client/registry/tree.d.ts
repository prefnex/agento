/* eslint-disable prettier/prettier */
import type { routes } from './index.ts'

export interface ApiDefinition {
  home: typeof routes['home']
  locale: {
    store: typeof routes['locale.store']
  }
  newAccount: {
    create: typeof routes['new_account.create']
    store: typeof routes['new_account.store']
  }
  session: {
    create: typeof routes['session.create']
    store: typeof routes['session.store']
    destroy: typeof routes['session.destroy']
  }
  dashboard: typeof routes['dashboard']
  terms: {
    accept: {
      show: typeof routes['terms.accept.show']
      store: typeof routes['terms.accept.store']
    }
  }
  admin: typeof routes['admin']
}
