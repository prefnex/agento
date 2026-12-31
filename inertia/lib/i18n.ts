import { IntlMessageFormat } from 'intl-messageformat'

export type TranslationValue = string | number | boolean | Date

/** A name inside a sentence of the other direction, so what follows it stays in order. */
export const isolate = (name: string) => `\u2068${name}\u2069`

export function formatIcuMessage(
  message: string,
  locale: string,
  values?: Record<string, TranslationValue>
): string {
  return new IntlMessageFormat(message, locale).format(values ?? {}) as string
}
