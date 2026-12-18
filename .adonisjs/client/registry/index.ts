/* eslint-disable prettier/prettier */
import type { AdonisEndpoint } from '@tuyau/core/types'
import type { Registry } from './schema.d.ts'
import type { ApiDefinition } from './tree.d.ts'

export type { Route, Path } from './schema.d.ts'

const placeholder: any = {}

const routes = {
  'home': {
    methods: ["GET","HEAD"],
    pattern: '/',
    tokens: [[0,"/"]],
    types: placeholder as Registry['home']['types'],
  },
  'locale.store': {
    methods: ["POST"],
    pattern: '/locale',
    tokens: [[0,"locale"]],
    types: placeholder as Registry['locale.store']['types'],
  },
  'email_verification.notice': {
    methods: ["GET","HEAD"],
    pattern: '/verify-email',
    tokens: [[0,"verify-email"]],
    types: placeholder as Registry['email_verification.notice']['types'],
  },
  'email_verification.confirm': {
    methods: ["GET","HEAD"],
    pattern: '/verify-email/confirm/:token',
    tokens: [[0,"verify-email"],[0,"confirm"],[1,"token"]],
    types: placeholder as Registry['email_verification.confirm']['types'],
  },
  'new_account.create': {
    methods: ["GET","HEAD"],
    pattern: '/signup',
    tokens: [[0,"signup"]],
    types: placeholder as Registry['new_account.create']['types'],
  },
  'new_account.store': {
    methods: ["POST"],
    pattern: '/signup',
    tokens: [[0,"signup"]],
    types: placeholder as Registry['new_account.store']['types'],
  },
  'session.create': {
    methods: ["GET","HEAD"],
    pattern: '/login',
    tokens: [[0,"login"]],
    types: placeholder as Registry['session.create']['types'],
  },
  'session.store': {
    methods: ["POST"],
    pattern: '/login',
    tokens: [[0,"login"]],
    types: placeholder as Registry['session.store']['types'],
  },
  'dashboard': {
    methods: ["GET","HEAD"],
    pattern: '/dashboard',
    tokens: [[0,"dashboard"]],
    types: placeholder as Registry['dashboard']['types'],
  },
  'terms.accept.show': {
    methods: ["GET","HEAD"],
    pattern: '/terms/accept',
    tokens: [[0,"terms"],[0,"accept"]],
    types: placeholder as Registry['terms.accept.show']['types'],
  },
  'terms.accept.store': {
    methods: ["POST"],
    pattern: '/terms/accept',
    tokens: [[0,"terms"],[0,"accept"]],
    types: placeholder as Registry['terms.accept.store']['types'],
  },
  'email_verification.resend': {
    methods: ["POST"],
    pattern: '/verify-email/resend',
    tokens: [[0,"verify-email"],[0,"resend"]],
    types: placeholder as Registry['email_verification.resend']['types'],
  },
  'session.destroy': {
    methods: ["POST"],
    pattern: '/logout',
    tokens: [[0,"logout"]],
    types: placeholder as Registry['session.destroy']['types'],
  },
  'settings.account.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/account',
    tokens: [[0,"settings"],[0,"account"]],
    types: placeholder as Registry['settings.account.show']['types'],
  },
  'settings.account.update': {
    methods: ["PATCH"],
    pattern: '/settings/account',
    tokens: [[0,"settings"],[0,"account"]],
    types: placeholder as Registry['settings.account.update']['types'],
  },
  'admin': {
    methods: ["GET","HEAD"],
    pattern: '/admin',
    tokens: [[0,"admin"]],
    types: placeholder as Registry['admin']['types'],
  },
  'admin.instance.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/instance',
    tokens: [[0,"admin"],[0,"instance"]],
    types: placeholder as Registry['admin.instance.show']['types'],
  },
  'admin.instance.general.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/general',
    tokens: [[0,"admin"],[0,"instance"],[0,"general"]],
    types: placeholder as Registry['admin.instance.general.update']['types'],
  },
  'admin.instance.registration.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/registration',
    tokens: [[0,"admin"],[0,"instance"],[0,"registration"]],
    types: placeholder as Registry['admin.instance.registration.update']['types'],
  },
  'admin.instance.legal.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/legal',
    tokens: [[0,"admin"],[0,"instance"],[0,"legal"]],
    types: placeholder as Registry['admin.instance.legal.update']['types'],
  },
  'admin.instance.mail.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/mail',
    tokens: [[0,"admin"],[0,"instance"],[0,"mail"]],
    types: placeholder as Registry['admin.instance.mail.update']['types'],
  },
  'admin.instance.mail.test': {
    methods: ["POST"],
    pattern: '/admin/instance/mail/test',
    tokens: [[0,"admin"],[0,"instance"],[0,"mail"],[0,"test"]],
    types: placeholder as Registry['admin.instance.mail.test']['types'],
  },
} as const satisfies Record<string, AdonisEndpoint>

export { routes }

export const registry = {
  routes,
  $tree: {} as ApiDefinition,
}

declare module '@tuyau/core/types' {
  export interface UserRegistry {
    routes: typeof routes
    $tree: ApiDefinition
  }
}
