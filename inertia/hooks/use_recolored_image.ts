import { useEffect, useState } from 'react'
import { recolorImage, type Matrix3, type Ramp } from '~/lib/character_look'

/** Kept for the page's life: a handful of small pictures per color. */
const done = new Map<string, string>()

/**
 * A picture of the character in the user's colors (ACC-28). Null until it
 * is ready, so nothing flashes in the original colors first; the original
 * itself when there is nothing to change, or if recoloring fails.
 */
export function useRecoloredImage(
  src: string | null,
  tint: { body: Matrix3 } | { cloth: Ramp } | null
): string | null {
  const key = src && tint ? `${src}|${JSON.stringify(tint)}` : null
  const [, setReady] = useState<string | null>(null)

  useEffect(() => {
    if (!src || !tint || !key || done.has(key)) {
      return
    }
    let cancelled = false
    void recolorImage(src, tint)
      .catch(() => src)
      .then((url) => {
        done.set(key, url)
        if (!cancelled) setReady(key)
      })
    return () => {
      cancelled = true
    }
    // `key` covers both `src` and `tint`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return key ? (done.get(key) ?? null) : src
}
