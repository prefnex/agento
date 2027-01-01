import { IntlMessageFormat } from 'intl-messageformat'

export type TranslationValue = string | number | boolean | Date

/** A name inside a sentence of the other direction, so what follows it stays in order. */
export const isolate = (name: string) => `\u2068${name}\u2069`

/** Keeps "2024.pptx" in order at the end of an Arabic file name. */
export const fileNameInOrder = (name: string) =>
  name.replace(/[\w().-]+\.[a-z0-9]{1,8}$/i, (ending) => `\u2066${ending}\u2069`)

/** For text the user will send: the marks above are for showing only. */
export const withoutMarks = (text: string) => text.replace(/[\u2066-\u2069]/g, '')

export function formatIcuMessage(
  message: string,
  locale: string,
  values?: Record<string, TranslationValue>
): string {
  return new IntlMessageFormat(message, locale).format(values ?? {}) as string
}
