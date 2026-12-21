import { type ReactNode } from 'react'
import BottomBar from '~/components/common/bottom_bar'
import FlashToasts from '~/components/common/flash_toasts'
import Rail from '~/components/common/rail'
import SystemProblemToast from '~/components/common/system_problem_toast'
import UpdateAvailableToast from '~/components/common/update_available_toast'
import SettingsOverlayProvider from '~/components/common/settings_overlay_provider'
import { useLiveUpdates } from '~/hooks/use_live_updates'

export default function AppLayout({ children }: { children: ReactNode }) {
  useLiveUpdates()
  return (
    <SettingsOverlayProvider>
      <div className="flex min-h-dvh w-full">
        <Rail />
        <div className="flex min-w-0 flex-1 flex-col pb-24 md:pb-0">
          <main className="flex w-full flex-1 flex-col gap-6 px-5 py-6 sm:px-8 lg:px-10 xl:px-12">
            {children}
          </main>
        </div>
        <BottomBar />
        <FlashToasts />
        <SystemProblemToast />
        <UpdateAvailableToast />
      </div>
    </SettingsOverlayProvider>
  )
}
