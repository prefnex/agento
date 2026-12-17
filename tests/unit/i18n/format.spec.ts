import { test } from '@japa/runner'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type FormatModule = {
  formatNumber: (value: number, locale: string, options?: Intl.NumberFormatOptions) => string
  formatDate: (value: Date, locale: string, options?: Intl.DateTimeFormatOptions) => string
}

test('AC8: formatNumber and formatDate use Latin digits for ar', async ({ assert }) => {
  /**
   * The helpers live in the Inertia client project, which the root
   * (composite) TypeScript project cannot import statically (TS6305),
   * so the module is loaded through a computed URL instead.
   */
  const moduleUrl = pathToFileURL(join(process.cwd(), 'inertia/lib/format.ts')).href
  const { formatDate, formatNumber } = (await import(moduleUrl)) as FormatModule

  const number = formatNumber(1234567.89, 'ar')
  assert.include(number.replace(/,/g, ''), '1234567')
  assert.isFalse(/[\u0660-\u0669]/.test(number))

  const date = formatDate(new Date('2026-12-17T12:00:00Z'), 'ar', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
  assert.include(date, '2026')
  assert.isFalse(/[\u0660-\u0669]/.test(date))
})
