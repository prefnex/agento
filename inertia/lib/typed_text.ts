/** Behind by any amount, it catches up in about this long. */
const CATCH_UP_MS = 700
/** Characters a second, at least: the last words don't crawl. */
const SLOWEST = 45

/** How much of `next` is on screen already, as part of what was shown before. */
export function sharedLength(shown: string, next: string): number {
  let length = 0
  while (length < shown.length && shown[length] === next[length]) {
    length++
  }
  return length
}

/** The next length to show, `elapsedMs` later. Never half of an emoji. */
export function nextLength(text: string, shown: number, elapsedMs: number): number {
  const behind = text.length - shown
  const step = Math.max((behind * elapsedMs) / CATCH_UP_MS, (SLOWEST * elapsedMs) / 1000, 1)
  const length = Math.min(text.length, shown + Math.ceil(step))
  const isLowSurrogate = /[\uDC00-\uDFFF]/.test(text[length] ?? '')
  return isLowSurrogate ? length + 1 : length
}
