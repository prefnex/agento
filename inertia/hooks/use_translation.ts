import { usePage } from '@inertiajs/react'
import { formatIcuMessage, type TranslationValue } from '~/lib/i18n'

/**
 * `t()` checks the page's own messages first (added by the controller when
 * it renders, via `pageMessages(ctx.i18n, '<namespace>')` on the server),
 * then the shared `common` messages.
 */
export function useTranslation() {
  const page = usePage<{ pageMessages?: Record<string, string> }>()

  const locale = page.props.locale ?? 'en'
  const direction = page.props.direction ?? (locale === 'ar' ? 'rtl' : 'ltr')
  const messages = page.props.messages ?? {}
  const pageMessages = page.props.pageMessages ?? {}

  const t = (key: string, values?: Record<string, TranslationValue>) => {
    const message = pageMessages[key] ?? messages[key]
    if (!message) {
      return key
    }
    return formatIcuMessage(message, locale, values)
  }

  return { t, locale, direction }
}
