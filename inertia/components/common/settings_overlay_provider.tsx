import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { usePage } from '@inertiajs/react'
import SettingsShell, {
  settingsSectionFromProps,
  type SettingsSection,
} from '~/components/common/settings_shell'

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
 * Global state for the in-place Settings overlay (K031/K033). Mounted
 * once in the app layout, it owns the open/section state every trigger
 * (rail more menu, mobile bar, `Ctrl+,`) drives. Opening, switching
 * sections and closing are purely local state changes — no Inertia
 * visit — because every authenticated page carries all four sections'
 * data in the shared `settingsData` prop. The overlay never touches the
 * URL or history, so the document URL stays on the real host page and
 * panel saves (`redirect().back()`) land back on that host page with
 * the overlay still open over it. The server-rendered `settingsSection`
 * prop from a deep-link visit still syncs the overlay open at that
 * section (and its disappearance closes it).
 */
export default function SettingsOverlayProvider({ children }: { children: ReactNode }) {
  const page = usePage()
  const serverSection = settingsSectionFromProps(page.props as unknown as Record<string, unknown>)
  const [section, setSection] = useState<SettingsSection>(() => serverSection ?? 'account')
  const [open, setOpen] = useState<boolean>(() => serverSection !== undefined)
  const [syncedSection, setSyncedSection] = useState<SettingsSection | undefined>(serverSection)

  // A server visit landing on (or leaving) a settings section syncs the
  // overlay during render, like the security panel's flash-dialog reset:
  // `syncedSection` remembers the last server value so a local close
  // (props unchanged) does not reopen it.
  if (syncedSection !== serverSection) {
    setSyncedSection(serverSection)
    if (serverSection) {
      setSection(serverSection)
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  const openSettings = useCallback(
    (target: SettingsSection = section) => {
      setSection(target)
      setOpen(true)
    },
    [section]
  )

  const switchSection = useCallback(
    (target: SettingsSection) => {
      if (target === section) {
        return
      }
      setSection(target)
    },
    [section]
  )

  const closeSettings = useCallback(() => {
    setOpen(false)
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
