import { IntlMessageFormat } from 'intl-messageformat'

export type TranslationValue = string | number | boolean | Date

export function formatIcuMessage(
  message: string,
  locale: string,
  values?: Record<string, TranslationValue>
): string {
  return new IntlMessageFormat(message, locale).format(values ?? {}) as string
}
