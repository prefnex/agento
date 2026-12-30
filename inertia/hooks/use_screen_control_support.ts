import { useEffect, useState } from 'react'
import { readScreenControlSupport, type ScreenControlSupport } from '~/lib/screen_control'

/** What this device's system allows, read again when the user comes back from its settings. */
export function useScreenControlSupport(isCurrent = true): ScreenControlSupport | null {
  const [support, setSupport] = useState<ScreenControlSupport | null>(null)
  useEffect(() => {
    if (!isCurrent) return
    const read = () => {
      readScreenControlSupport().then(setSupport, () => setSupport(null))
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [isCurrent])
  return support
}
