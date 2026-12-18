import { useEffect, useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { usePage } from '@inertiajs/react'
import { useTranslation } from '~/hooks/use_translation'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'

const COOKIE = 'app_theme'
const ONE_YEAR = 60 * 60 * 24 * 365

type ThemeMode = 'light' | 'dark' | 'system'

function isThemeMode(value: string | undefined): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

export default function ModeSwitcher() {
  const { t } = useTranslation()
  const page = usePage()
  const sharedMode = page.props.preferences?.mode
  const signedInUser = page.props.user
  const [mode, setMode] = useState<ThemeMode>(isThemeMode(sharedMode) ? sharedMode : 'system')

  useEffect(() => {
    if (mode !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = (matches: boolean) => {
      document.documentElement.setAttribute('data-scheme', matches ? 'dark' : 'light')
    }
    sync(media.matches)
    const onChange = (event: MediaQueryListEvent) => sync(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [mode])

  const apply = (next: ThemeMode) => {
    setMode(next)
    const scheme =
      next === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : next
    document.documentElement.setAttribute('data-mode', next)
    document.documentElement.setAttribute('data-scheme', scheme)
    document.cookie = `${COOKIE}=${next}; path=/; max-age=${ONE_YEAR}; samesite=lax`
  }

  // Signed-in users manage the mode in Settings > Appearance; the
  // server resolves their mode from user_preferences, so this guest
  // cookie control would be dead (and revert on reload) for them.
  if (signedInUser) {
    return null
  }

  return (
    <ToggleGroup
      value={[mode]}
      onValueChange={(values) => {
        const next = values[0]
        if (isThemeMode(next) && next !== mode) {
          apply(next)
        }
      }}
    >
      <ToggleGroupItem value="light" aria-label={t('common.theme.light')}>
        <Sun className="size-4" />
      </ToggleGroupItem>
      <ToggleGroupItem value="dark" aria-label={t('common.theme.dark')}>
        <Moon className="size-4" />
      </ToggleGroupItem>
      <ToggleGroupItem value="system" aria-label={t('common.theme.system')}>
        <Monitor className="size-4" />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
