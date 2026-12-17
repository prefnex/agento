export function formatNumber(
  value: number | bigint,
  locale: string,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(locale, { ...options, numberingSystem: 'latn' }).format(value)
}

export function formatDate(
  value: Date | number | string,
  locale: string,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat(locale, { ...options, numberingSystem: 'latn' }).format(date)
}
