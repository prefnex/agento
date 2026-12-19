export function formatNumber(
  value: number | bigint,
  locale: string,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(locale, { ...options, numberingSystem: 'latn' }).format(value)
}

export function formatBytes(value: number, locale: string): string {
  if (value < 1024) {
    return `${formatNumber(value, locale)} B`
  }
  const units = ['KB', 'MB', 'GB', 'TB']
  let amount = value / 1024
  let unit = units[0]
  for (let i = 1; i < units.length && amount >= 1024; i++) {
    amount /= 1024
    unit = units[i]
  }
  return `${formatNumber(Math.round(amount * 10) / 10, locale)} ${unit}`
}

export function formatDate(
  value: Date | number | string,
  locale: string,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat(locale, { ...options, numberingSystem: 'latn' }).format(date)
}
