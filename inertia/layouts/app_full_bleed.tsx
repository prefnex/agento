import { type ReactNode } from 'react'
import BottomBar from '~/components/common/bottom_bar'
import FlashToasts from '~/components/common/flash_toasts'
import Rail from '~/components/common/rail'
import SystemProblemToast from '~/components/common/system_problem_toast'
import UpdateAvailableToast from '~/components/common/update_available_toast'
import SettingsOverlayProvider from '~/components/common/settings_overlay_provider'
import { useLiveUpdates } from '~/hooks/use_live_updates'

/**
 * Full-bleed app shell for split-view workspaces (Chats): keeps the Rail,
 * mobile BottomBar, Settings overlay, and toasts with zero outer padding so
 * columns span `100dvh` edge-to-edge like a native desktop app.
 */
export default function AppFullBleedLayout({ children }: { children: ReactNode }) {
  useLiveUpdates()
  return (
    <SettingsOverlayProvider>
      <div className="flex h-dvh w-full overflow-hidden">
        <Rail />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden pb-18 md:pb-0">{children}</div>
        <BottomBar />
        <FlashToasts />
        <SystemProblemToast />
        <UpdateAvailableToast />
      </div>
    </SettingsOverlayProvider>
  )
}
