import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

export type ScannedRoutes = {
  ALL: {
    'home': { paramsTuple?: []; params?: {} }
    'locale.store': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'new_account.store': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'session.store': { paramsTuple?: []; params?: {} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'terms.accept.store': { paramsTuple?: []; params?: {} }
    'email_verification.resend': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'settings.account.update': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
    'admin.instance.general.update': { paramsTuple?: []; params?: {} }
    'admin.instance.registration.update': { paramsTuple?: []; params?: {} }
    'admin.instance.legal.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.test': { paramsTuple?: []; params?: {} }
  }
  GET: {
    'home': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
  }
  HEAD: {
    'home': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
  }
  POST: {
    'locale.store': { paramsTuple?: []; params?: {} }
    'new_account.store': { paramsTuple?: []; params?: {} }
    'session.store': { paramsTuple?: []; params?: {} }
    'terms.accept.store': { paramsTuple?: []; params?: {} }
    'email_verification.resend': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.test': { paramsTuple?: []; params?: {} }
  }
  PATCH: {
    'settings.account.update': { paramsTuple?: []; params?: {} }
    'admin.instance.general.update': { paramsTuple?: []; params?: {} }
    'admin.instance.registration.update': { paramsTuple?: []; params?: {} }
    'admin.instance.legal.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.update': { paramsTuple?: []; params?: {} }
  }
}
declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends ScannedRoutes {}
}