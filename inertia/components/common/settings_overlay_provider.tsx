import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePage } from '@inertiajs/react'
import { useRouter } from '@adonisjs/inertia/react'
import SettingsShell, {
  settingsSectionFromProps,
  type SettingsSection,
} from '~/components/common/settings_shell'

const SECTION_ROUTES = {
  account: 'settings.account.show',
  security: 'settings.security.show',
  assistant: 'settings.assistant.show',
  appearance: 'settings.appearance.show',
} as const

interface SettingsOverlayContextValue {
  open: boolean
  section: SettingsSection
  openSettings: (section?: SettingsSection) => void
  closeSettings: () => void
  toggleSettings: () => void
  switchSection: (section: SettingsSection) => void
}

const SettingsOverlayContext = createContext<SettingsOverlayContextValue | null>(null)

export function useSettingsOverlay(): SettingsOverlayContextValue {
  const context = useContext(SettingsOverlayContext)
  if (!context) {
    throw new Error('useSettingsOverlay must be used within SettingsOverlayProvider')
  }
  return context
}

/**
 * Global state for the in-place Settings overlay (K031). Mounted once in
 * the app layout, it owns the open/section state every trigger (rail
 * more menu, mobile bar, `Ctrl+,`) drives. Section data itself always
 * comes from the section route: opening or switching visits the route
 * with `preserveState` (the dashboard component stays mounted and its
 * props swap to the section's), and the server-rendered
 * `settingsSection` prop from a deep link syncs the overlay open.
 * Closing only replaces the URL back to the path captured when the
 * overlay was opened — no navigation, so the page underneath is intact.
 */
export default function SettingsOverlayProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const page = usePage()
  const serverSection = settingsSectionFromProps(page.props as unknown as Record<string, unknown>)
  const [section, setSection] = useState<SettingsSection>(() => serverSection ?? 'account')
  const [open, setOpen] = useState<boolean>(() => serverSection !== undefined)
  const returnPathRef = useRef<string>('/dashboard')
  const [syncedSection, setSyncedSection] = useState<SettingsSection | undefined>(serverSection)

  // A server visit landing on (or leaving) a settings section syncs the
  // overlay during render, like the security panel's flash-dialog reset:
  // `syncedSection` remembers the last server value so a local close
  // (URL replaced, props unchanged) does not reopen it.
  if (syncedSection !== serverSection) {
    setSyncedSection(serverSection)
    if (serverSection) {
      setSection(serverSection)
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  const visitSection = useCallback(
    (target: SettingsSection, onSuccess: () => void) => {
      router.visit(
        { route: SECTION_ROUTES[target] },
        { preserveState: true, preserveScroll: true, replace: true, onSuccess }
      )
    },
    [router]
  )

  const openSettings = useCallback(
    (target: SettingsSection = section) => {
      if (!open) {
        const path = `${window.location.pathname}${window.location.search}`
        returnPathRef.current = path.startsWith('/settings/') ? '/dashboard' : path
      }
      visitSection(target, () => {
        setSection(target)
        setOpen(true)
      })
    },
    [open, section, visitSection]
  )

  const switchSection = useCallback(
    (target: SettingsSection) => {
      if (target === section && serverSection === target) {
        return
      }
      visitSection(target, () => setSection(target))
    },
    [section, serverSection, visitSection]
  )

  const closeSettings = useCallback(() => {
    setOpen(false)
    window.history.replaceState(null, '', returnPathRef.current)
  }, [])

  const toggleSettings = useCallback(() => {
    if (open) {
      closeSettings()
    } else {
      openSettings()
    }
  }, [closeSettings, open, openSettings])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) {
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.key !== ',') {
        return
      }
      event.preventDefault()
      toggleSettings()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleSettings])

  return (
    <SettingsOverlayContext.Provider
      value={{ open, section, openSettings, closeSettings, toggleSettings, switchSection }}
    >
      {children}
      <SettingsShell
        open={open}
        section={section}
        onOpenChange={(next) => {
          if (!next) {
            closeSettings()
          }
        }}
        onSectionChange={switchSection}
      />
    </SettingsOverlayContext.Provider>
  )
}
