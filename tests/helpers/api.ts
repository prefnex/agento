import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import formats from 'ajv-formats'
import type { ApiClient, ApiRequest, ApiResponse } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import { parse } from 'yaml'
import { API_PREFIX } from '#config/api'
import type User from '#models/user'
import ApiTokenService from '#services/account/api_token_service'
import MailSettingsService from '#services/settings/mail_settings_service'

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
type Json = Record<string, any>

/** The contract of the app's API (T109 API-06). */
export const contract: Json = parse(
  readFileSync(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8')
)

const ajv = new Ajv2020({ strict: false, allErrors: true })
formats.default(ajv)
ajv.addSchema(contract, 'contract')

/** Every `METHOD /path` of the contract, with `{param}` names. */
export function contractRoutes(document: Json = contract): string[] {
  return Object.entries<Json>(document.paths).flatMap(([path, item]) =>
    ['get', 'post', 'put', 'patch', 'delete']
      .filter((method) => method in item)
      .map((method) => `${method.toUpperCase()} ${path}`)
  )
}

function pointer(...parts: string[]): string {
  return parts
    .map((part) => encodeURIComponent(part.replaceAll('~', '~0').replaceAll('/', '~1')))
    .join('/')
}

/** The parts of a response the contract speaks about. */
export type ContractResponse = Pick<ApiResponse, 'status' | 'text' | 'body'>

/** Throws when the response is not one the contract describes. */
export function assertContract(method: Method, path: string, response: ContractResponse): void {
  const url = path.split('?')[0].slice(API_PREFIX.length)
  const status = response.status()
  const label = `${method.toUpperCase()} ${path} ${status}`

  const template = Object.keys(contract.paths).find(
    (candidate) =>
      method in contract.paths[candidate] &&
      new RegExp(`^${candidate.replaceAll(/\{\w+\}/g, '[^/]+')}$`).test(url)
  )

  let ref = 'contract#/components/schemas/Errors'
  if (template) {
    const { responses } = contract.paths[template][method]
    const key = String(status) in responses ? String(status) : 'default'
    if (key === 'default' && status < 400) {
      throw new Error(`${label} is not in the contract`)
    }
    const shared = responses[key].$ref as string | undefined
    const name = shared?.split('/').at(-1)
    const content = name ? contract.components.responses[name].content : responses[key].content
    if (!content) {
      if (response.text()) throw new Error(`${label} must have no body`)
      return
    }
    // A file's bytes have no schema.
    if (!('application/json' in content)) return
    const base = name
      ? pointer('components', 'responses', name)
      : pointer('paths', template, method, 'responses', key)
    ref = `contract#/${base}/${pointer('content', 'application/json', 'schema')}`
  } else if (status !== 404) {
    throw new Error(`${label} is not in the contract`)
  }

  const validate = ajv.compile({ $ref: ref })
  if (!validate(response.body())) {
    throw new Error(`${label} breaks the contract: ${ajv.errorsText(validate.errors)}`)
  }
}

/** Throws when a value is not what the contract's schema of that name describes. */
export function assertSchema(name: string, value: unknown): void {
  const validate = ajv.compile({ $ref: `contract#/${pointer('components', 'schemas', name)}` })
  if (!validate(value)) {
    throw new Error(`not a ${name}: ${ajv.errorsText(validate.errors)}`)
  }
}

/** Signs a user in as the app does. */
export async function apiSignIn(user: User, client = 'app/1.0.0; os=linux') {
  const tokens = await app.container.make(ApiTokenService)
  return tokens.issue(user, { userAgent: 'Tauri', ip: '127.0.0.1', client })
}

/** Sends one API request and checks its response against the contract. */
export async function api(
  client: ApiClient,
  method: Method,
  path: string,
  options: {
    token?: string
    json?: object
    headers?: Record<string, string>
    file?: { contents: Buffer; name: string; type: string }
    fields?: Record<string, string>
  } = {}
): Promise<ApiResponse> {
  const request: ApiRequest = client[method](path).redirects(0)
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    request.header(name, value)
  }
  if (options.token) request.header('Authorization', `Bearer ${options.token}`)
  if (options.json) request.json(options.json as Json)
  if (options.file) {
    const { contents, name, type } = options.file
    request.file('file', contents, { filename: name, contentType: type })
  }
  for (const [name, value] of Object.entries(options.fields ?? {})) {
    request.field(name, value)
  }
  const response = await request
  assertContract(method, path, response)
  return response
}

/** Turns mail on, which makes email verification required; returns the undo. */
export async function configureMail(): Promise<() => void> {
  const mail = await app.container.make(MailSettingsService)
  const restore = mail.setEnvReaderForTesting(() => ({
    transport: 'resend',
    fromName: 'Agento',
    fromAddress: 'no-reply@agento.test',
    secret: 're_test_key',
  }))
  mail.clearCache()
  return () => {
    restore()
    mail.clearCache()
  }
}
