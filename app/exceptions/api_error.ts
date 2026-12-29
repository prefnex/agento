import type { HttpContext } from '@adonisjs/core/http'
import {
  describeKnownError,
  errorCode,
  translated,
  type ErrorDescription,
} from '#exceptions/error_description'

export interface ApiErrorBody {
  errors: (ErrorDescription & { requestId?: string })[]
}

interface ValidationMessage {
  field: string
  message: string
  rule: string
}

function errorStatus(error: unknown): number {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const { status } = error
    if (typeof status === 'number' && status >= 400 && status < 600) {
      return status
    }
  }
  return 500
}

function errorReason(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'reason' in error) {
    return typeof error.reason === 'string' ? error.reason : undefined
  }
  return undefined
}

/** Translation key for an expected error that has no message of its own. */
function genericKey(status: number): string {
  if (status === 404) return 'errors.api.notFound'
  if (status === 401) return 'errors.E_UNAUTHORIZED_ACCESS'
  if (status === 403) return 'errors.E_AUTHORIZATION_FAILURE'
  if (status === 429) return 'errors.E_TOO_MANY_REQUESTS'
  return 'errors.api.invalidRequest'
}

/**
 * Any error under `/api/v1` as the one JSON shape of T109 API-03. An
 * unexpected error keeps its details in the log and gives the user a
 * request id only.
 */
export function describeApiError(
  error: unknown,
  ctx: HttpContext
): { status: number; body: ApiErrorBody } {
  const known = describeKnownError(error, ctx)
  if (known) {
    return { status: known.status, body: { errors: [known.description] } }
  }

  const status = errorStatus(error)
  const code = errorCode(error)

  if (code === 'E_VALIDATION_ERROR') {
    const messages = (error as { messages?: ValidationMessage[] }).messages ?? []
    return {
      status: 422,
      body: {
        errors: messages.map(({ field, message, rule }) => ({
          code,
          message,
          field,
          reason: rule,
        })),
      },
    }
  }

  if (status >= 500 || !code) {
    const message = translated(
      ctx,
      status >= 500 ? 'errors.pages.server_error.message' : genericKey(status),
      'The request failed.'
    )
    return {
      status,
      body: {
        errors: [
          status >= 500
            ? { code: 'INTERNAL_ERROR', message, requestId: ctx.request.id() ?? '' }
            : { code: 'REQUEST_FAILED', message },
        ],
      },
    }
  }

  const reason = errorReason(error)
  const general = translated(
    ctx,
    `errors.${code}`,
    translated(ctx, genericKey(status), 'The request failed.')
  )
  const message = reason ? translated(ctx, `errors.reasons.${code}.${reason}`, general) : general
  return { status, body: { errors: [{ code, message, ...(reason ? { reason } : {}) }] } }
}
